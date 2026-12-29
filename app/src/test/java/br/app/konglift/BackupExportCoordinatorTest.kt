package br.app.konglift

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.Executor

class BackupExportCoordinatorTest {
    private class QueueExecutor : Executor {
        val tasks = ArrayDeque<Runnable>()

        override fun execute(command: Runnable) {
            tasks += command
        }

        fun runAll() {
            while (tasks.isNotEmpty()) tasks.removeFirst().run()
        }
    }

    private class FakeDocument(
        var content: ByteArray = ByteArray(0),
        var sizeKnown: Boolean = true,
        var sizeThrows: Boolean = false,
        var openReturnsNull: Boolean = false,
        var openThrows: Boolean = false,
        var failAfterBytes: Int? = null,
        var readable: Boolean = true,
        var corruptOnRead: Boolean = false,
    )

    private class FakeDocuments : ExportDocuments<String> {
        val files = mutableMapOf<String, FakeDocument>()
        val deleted = mutableListOf<String>()
        val opened = mutableListOf<String>()
        var deleteSucceeds = true

        fun file(name: String) = files.getOrPut(name) { FakeDocument() }

        override fun size(document: String): Long? {
            val file = file(document)
            if (file.sizeThrows) throw SecurityException("sem acesso ao tamanho")
            return if (file.sizeKnown) file.content.size.toLong() else null
        }

        override fun openForTruncatedWrite(document: String): OutputStream? {
            val file = file(document)
            opened += document
            if (file.openThrows) throw FileNotFoundException("modo wt não suportado")
            if (file.openReturnsNull) return null
            file.content = ByteArray(0)
            return object : OutputStream() {
                override fun write(byte: Int) {
                    val limit = file.failAfterBytes
                    if (limit != null && file.content.size >= limit) throw IOException("disco cheio simulado")
                    file.content += byte.toByte()
                }
            }
        }

        override fun openForRead(document: String): InputStream? {
            val file = file(document)
            if (!file.readable) throw SecurityException("leitura não permitida")
            return ByteArrayInputStream(if (file.corruptOnRead) file.content.copyOf(1) else file.content)
        }

        override fun delete(document: String): Boolean {
            deleted += document
            if (deleteSucceeds) files.remove(document)
            return deleteSucceeds
        }

        override fun displayName(document: String): String = "nome de $document"
    }

    private val main = QueueExecutor()
    private val io = QueueExecutor()
    private val documents = FakeDocuments()
    private val scripts = mutableListOf<String>()
    private val launched = mutableListOf<String>()
    private var launchFailure: RuntimeException? = null
    private val delivery = ResultDelivery { scripts += it }

    private fun coordinator(maxBytes: Int = MAX_BACKUP_BYTES) =
        BackupExportCoordinator(main, io, documents, delivery, { name ->
            launchFailure?.let { throw it }
            launched += name
        }, maxBytes)

    private fun delivered(vararg results: ExportResult) = assertEquals(results.map { it.toScript() }, scripts)

    @Test
    fun `sucesso com seletor na thread principal, gravação fora dela e resultado só depois de gravar`() {
        val export = coordinator()
        assertTrue(export.begin("1", "konglift-backup-2026-12-29.json", "{\"a\":\"é\"}"))
        assertEquals(emptyList<String>(), launched)
        main.runAll()
        assertEquals(listOf("konglift-backup-2026-12-29.json"), launched)
        export.onDocumentChosen("doc")
        assertTrue(documents.opened.isEmpty())
        assertEquals(emptyList<String>(), scripts)
        io.runAll()
        assertArrayEquals("{\"a\":\"é\"}".toByteArray(Charsets.UTF_8), documents.file("doc").content)
        delivered(ExportResult.Saved("1", "nome de doc"))
    }

    @Test
    fun `só uma exportação por vez`() {
        val export = coordinator()
        assertTrue(export.begin("1", "a.json", "A"))
        assertFalse(export.begin("2", "b.json", "B"))
        main.runAll()
        assertEquals(listOf("a.json"), launched)
        export.onDocumentChosen("doc")
        assertFalse(export.begin("3", "c.json", "C"))
        io.runAll()
        assertTrue(export.begin("4", "d.json", "D"))
    }

    @Test
    fun `cancelamento libera nova exportação e não grava nada`() {
        val export = coordinator()
        assertTrue(export.begin("1", "a.json", "A"))
        main.runAll()
        export.onDocumentChosen(null)
        delivered(ExportResult.Cancelled("1"))
        assertTrue(io.tasks.isEmpty())
        assertTrue(documents.opened.isEmpty())
        assertTrue(export.begin("2", "a.json", "A"))
    }

    private fun exportTo(document: String, content: String = "{\"novo\":1}") {
        val export = coordinator()
        assertTrue(export.begin("1", "a.json", content))
        main.runAll()
        export.onDocumentChosen(document)
        io.runAll()
    }

    private fun writeFailedRemoving(removed: Boolean) =
        ExportResult.Failed("1", ExportResult.REASON_WRITE_FAILED, "nome de doc", removed)

    private val writeFailedKeeping =
        ExportResult.Failed("1", ExportResult.REASON_WRITE_FAILED, "nome de doc", null, existingFileKept = true)

    @Test
    fun `arquivo novo vazio recebe o conteúdo e não é apagado`() {
        exportTo("doc")
        assertArrayEquals("{\"novo\":1}".toByteArray(), documents.file("doc").content)
        assertTrue(documents.deleted.isEmpty())
        delivered(ExportResult.Saved("1", "nome de doc"))
    }

    @Test
    fun `arquivo existente maior é sobrescrito por inteiro sem sobras`() {
        documents.file("doc").content = "x".repeat(500).toByteArray()
        exportTo("doc", "{}")
        assertArrayEquals("{}".toByteArray(), documents.file("doc").content)
        delivered(ExportResult.Saved("1", "nome de doc"))
    }

    @Test
    fun `arquivo novo vazio com falha ao abrir é apagado`() {
        documents.file("doc").openThrows = true
        exportTo("doc")
        assertEquals(listOf("doc"), documents.deleted)
        delivered(writeFailedRemoving(true))
    }

    @Test
    fun `arquivo novo vazio sem fluxo de escrita é apagado`() {
        documents.file("doc").openReturnsNull = true
        exportTo("doc")
        assertEquals(listOf("doc"), documents.deleted)
        delivered(writeFailedRemoving(true))
    }

    @Test
    fun `arquivo novo vazio com falha no meio da gravação é apagado`() {
        documents.file("doc").failAfterBytes = 3
        exportTo("doc")
        assertEquals(listOf("doc"), documents.deleted)
        delivered(writeFailedRemoving(true))
    }

    @Test
    fun `falha ao apagar o arquivo vazio é informada`() {
        documents.file("doc").failAfterBytes = 3
        documents.deleteSucceeds = false
        exportTo("doc")
        delivered(writeFailedRemoving(false))
    }

    @Test
    fun `arquivo existente com conteúdo e falha no meio da gravação não é apagado`() {
        documents.file("doc").content = "backup anterior".toByteArray()
        documents.file("doc").failAfterBytes = 3
        exportTo("doc")
        assertTrue(documents.deleted.isEmpty())
        assertTrue(documents.files.containsKey("doc"))
        delivered(writeFailedKeeping)
    }

    @Test
    fun `arquivo existente com conteúdo e falha ao abrir não é apagado nem alterado`() {
        documents.file("doc").content = "backup anterior".toByteArray()
        documents.file("doc").openThrows = true
        exportTo("doc")
        assertTrue(documents.deleted.isEmpty())
        assertArrayEquals("backup anterior".toByteArray(), documents.file("doc").content)
        delivered(writeFailedKeeping)
    }

    @Test
    fun `tamanho desconhecido conta como não vazio`() {
        documents.file("doc").sizeKnown = false
        documents.file("doc").failAfterBytes = 0
        exportTo("doc")
        assertTrue(documents.deleted.isEmpty())
        delivered(writeFailedKeeping)
    }

    @Test
    fun `falha ao consultar o tamanho conta como não vazio`() {
        documents.file("doc").sizeThrows = true
        documents.file("doc").openThrows = true
        exportTo("doc")
        assertTrue(documents.deleted.isEmpty())
        delivered(writeFailedKeeping)
    }

    @Test
    fun `conteúdo lido de volta diferente apaga só arquivo que estava vazio`() {
        documents.file("doc").corruptOnRead = true
        exportTo("doc")
        assertEquals(listOf("doc"), documents.deleted)
        delivered(writeFailedRemoving(true))
    }

    @Test
    fun `conteúdo lido de volta diferente em arquivo existente não o apaga`() {
        documents.file("doc").content = "backup anterior".toByteArray()
        documents.file("doc").corruptOnRead = true
        exportTo("doc")
        assertTrue(documents.deleted.isEmpty())
        delivered(writeFailedKeeping)
    }

    @Test
    fun `provedor que grava mas não permite ler de volta confia na gravação e nunca apaga`() {
        documents.file("novo").readable = false
        documents.file("existente").apply {
            content = "backup anterior".toByteArray()
            readable = false
        }
        exportTo("novo")
        exportTo("existente")
        assertTrue(documents.deleted.isEmpty())
        assertArrayEquals("{\"novo\":1}".toByteArray(), documents.file("existente").content)
        delivered(ExportResult.Saved("1", "nome de novo"), ExportResult.Saved("1", "nome de existente"))
    }

    @Test
    fun `interrupção com documento vazio apaga e informa`() {
        val export = coordinator()
        documents.file("orfao")
        export.onDocumentChosen("orfao")
        io.runAll()
        assertEquals(listOf("orfao"), documents.deleted)
        assertEquals(emptyList<String>(), scripts)
        export.markReady()
        delivered(ExportResult.Failed(null, ExportResult.REASON_INTERRUPTED, "nome de orfao", true))
    }

    @Test
    fun `interrupção com documento existente não o toca`() {
        val export = coordinator()
        documents.file("orfao").content = "backup anterior".toByteArray()
        export.onDocumentChosen("orfao")
        io.runAll()
        export.markReady()
        assertTrue(documents.deleted.isEmpty())
        assertTrue(documents.opened.isEmpty())
        assertArrayEquals("backup anterior".toByteArray(), documents.file("orfao").content)
        delivered(ExportResult.Failed(null, ExportResult.REASON_INTERRUPTED, "nome de orfao", null, existingFileKept = true))
    }

    @Test
    fun `interrupção com tamanho desconhecido não toca o documento`() {
        val export = coordinator()
        documents.file("orfao").sizeKnown = false
        export.onDocumentChosen("orfao")
        io.runAll()
        export.markReady()
        assertTrue(documents.deleted.isEmpty())
        delivered(ExportResult.Failed(null, ExportResult.REASON_INTERRUPTED, "nome de orfao", null, existingFileKept = true))
    }

    @Test
    fun `cancelamento sem exportação pendente é ignorado`() {
        val export = coordinator()
        export.onDocumentChosen(null)
        export.markReady()
        assertTrue(io.tasks.isEmpty())
        assertEquals(emptyList<String>(), scripts)
    }

    @Test
    fun `resultado repetido durante a gravação é ignorado e não apaga o documento`() {
        val export = coordinator()
        export.begin("1", "a.json", "A")
        main.runAll()
        export.onDocumentChosen("doc")
        export.onDocumentChosen("doc")
        export.onDocumentChosen(null)
        io.runAll()
        assertTrue(documents.deleted.isEmpty())
        delivered(ExportResult.Saved("1", "nome de doc"))
    }

    @Test
    fun `seletor indisponível informa erro e libera nova exportação`() {
        launchFailure = IllegalStateException("sem seletor")
        val export = coordinator()
        assertTrue(export.begin("1", "a.json", "A"))
        main.runAll()
        delivered(ExportResult.Failed("1", ExportResult.REASON_PICKER_UNAVAILABLE, null, null))
        launchFailure = null
        assertTrue(export.begin("2", "a.json", "A"))
    }

    @Test
    fun `entradas inválidas ou grandes demais são recusadas sem abrir o seletor`() {
        val export = coordinator(maxBytes = 8)
        val invalid =
            listOf(
                Triple(null, "a.json", "A"),
                Triple("1", null, "A"),
                Triple("1", "a.json", null),
                Triple("x", "a.json", "A"),
                Triple("1", "../a.json", "A"),
                Triple("1", "a.txt", "A"),
                Triple("1", "a.json", "x".repeat(9)),
                Triple("1", "a.json", "é".repeat(5)),
            )
        for ((requestId, name, content) in invalid) {
            assertFalse("$requestId $name $content", export.begin(requestId, name, content))
        }
        main.runAll()
        assertEquals(emptyList<String>(), launched)
        assertTrue(export.begin("1", "a.json", "12345678"))
    }

    @Test
    fun `resultados esperam o JS ficar pronto e são descartados após fechar`() {
        val posted = mutableListOf<String>()
        val gate = ResultDelivery { posted += it }
        gate.deliver(ExportResult.Cancelled("1"))
        assertEquals(emptyList<String>(), posted)
        gate.markReady()
        gate.markReady()
        assertEquals(listOf(ExportResult.Cancelled("1").toScript()), posted)
        gate.deliver(ExportResult.Cancelled("2"))
        gate.close()
        gate.deliver(ExportResult.Cancelled("3"))
        gate.markReady()
        assertEquals(listOf(ExportResult.Cancelled("1").toScript(), ExportResult.Cancelled("2").toScript()), posted)
    }

    @Test
    fun `script de resultado chama o callback do JS com JSON escapado`() {
        assertEquals(
            "typeof window.onAndroidBackupResult === 'function' && " +
                "window.onAndroidBackupResult({\"requestId\":\"7\",\"status\":\"saved\",\"name\":\"a \\\"b\\\".json\"})",
            ExportResult.Saved("7", "a \"b\".json").toScript(),
        )
        assertEquals(
            "typeof window.onAndroidBackupResult === 'function' && " +
                "window.onAndroidBackupResult({\"requestId\":null,\"status\":\"error\",\"reason\":\"interrupted\",\"name\":null,\"emptyFileRemoved\":false,\"existingFileKept\":false})",
            ExportResult.Failed(null, ExportResult.REASON_INTERRUPTED, null, false).toScript(),
        )
        assertEquals(
            "typeof window.onAndroidBackupResult === 'function' && " +
                "window.onAndroidBackupResult({\"requestId\":\"2\",\"status\":\"cancelled\"})",
            ExportResult.Cancelled("2").toScript(),
        )
    }
}

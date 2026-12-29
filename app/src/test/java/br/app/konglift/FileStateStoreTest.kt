package br.app.konglift

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class FileStateStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val directory: File get() = folder.root
    private val stateFile: File get() = File(directory, STATE_FILE_NAME)
    private fun leftoverTempFiles() = directory.listFiles { file -> file.name.endsWith(".tmp") }.orEmpty().toList()

    @Test
    fun `arquivo ausente carrega como Missing`() {
        assertEquals(LoadResult.Missing, FileStateStore(directory).load())
    }

    @Test
    fun `gravar e ler preserva o conteúdo UTF-8`() {
        val content = """{"reps":"8–10","foco":"Ênfase em peitoral"}"""
        val store = FileStateStore(directory)
        assertTrue(store.save(content))
        assertEquals(LoadResult.Found(content), FileStateStore(directory).load())
        assertTrue(leftoverTempFiles().isEmpty())
    }

    @Test
    fun `nova gravação substitui a anterior`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("primeiro"))
        assertTrue(store.save("segundo"))
        assertEquals(LoadResult.Found("segundo"), store.load())
    }

    @Test
    fun `falha no meio da escrita não perde o arquivo anterior`() {
        assertTrue(FileStateStore(directory).save("anterior"))
        val failingMidWrite =
            FileStateStore(directory, writer = { output, bytes ->
                output.write(bytes, 0, bytes.size / 2)
                throw IOException("disco cheio simulado")
            })
        assertFalse(failingMidWrite.save("novo conteúdo bem maior que o anterior"))
        assertEquals("anterior", stateFile.readText())
        assertEquals(LoadResult.Found("anterior"), FileStateStore(directory).load())
        assertTrue(leftoverTempFiles().isEmpty())
    }

    @Test
    fun `falha no rename não perde o arquivo anterior`() {
        assertTrue(FileStateStore(directory).save("anterior"))
        val failingMove = FileStateStore(directory, mover = { _, _ -> throw IOException("rename falhou") })
        assertFalse(failingMove.save("novo"))
        assertEquals(LoadResult.Found("anterior"), FileStateStore(directory).load())
        assertTrue(leftoverTempFiles().isEmpty())
    }

    @Test
    fun `conteúdo acima do limite é recusado sem tocar no arquivo`() {
        val store = FileStateStore(directory, maxBytes = 16)
        assertTrue(store.save("pequeno"))
        assertFalse(store.save("x".repeat(17)))
        assertFalse(store.save("é".repeat(9)))
        assertEquals(LoadResult.Found("pequeno"), store.load())
    }

    @Test
    fun `falha de leitura é Failed e não Missing`() {
        assertTrue(stateFile.mkdir())
        assertTrue(FileStateStore(directory).load() is LoadResult.Failed)
    }

    @Test
    fun `guardar cópia move o conteúdo para backup e libera nova gravação`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("lixo"))
        assertEquals("state.backup.1234.json", store.archiveCorrupted("1234"))
        assertEquals("lixo", File(directory, "state.backup.1234.json").readText())
        assertEquals(LoadResult.Missing, store.load())
        assertTrue(store.save("novo"))
        assertEquals(LoadResult.Found("novo"), store.load())
    }

    @Test
    fun `timestamp inválido é recusado sem tocar no arquivo`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("dado"))
        for (timestamp in listOf("", "../x", "12a", "1".repeat(21), "1/2")) {
            assertNull(timestamp, store.archiveCorrupted(timestamp))
        }
        assertEquals(LoadResult.Found("dado"), store.load())
        assertEquals(listOf(STATE_FILE_NAME), directory.list().orEmpty().toList())
    }

    @Test
    fun `falha ao gravar a cópia mantém o arquivo original`() {
        assertTrue(FileStateStore(directory).save("original"))
        val failing = FileStateStore(directory, writer = { _, _ -> throw IOException("falha simulada") })
        assertNull(failing.archiveCorrupted("99"))
        assertEquals(LoadResult.Found("original"), FileStateStore(directory).load())
        assertFalse(File(directory, "state.backup.99.json").exists())
    }

    private fun safetyNames() = directory.list().orEmpty().filter { it.startsWith("state.pre-restore.") }.sorted()

    @Test
    fun `cópia de segurança copia o estado atual para arquivo separado`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("atual"))
        assertEquals("state.pre-restore.1000.json", store.saveSafetyCopy("1000"))
        assertEquals("atual", File(directory, "state.pre-restore.1000.json").readText())
        assertEquals(LoadResult.Found("atual"), store.load())
        assertTrue(leftoverTempFiles().isEmpty())
    }

    @Test
    fun `sem estado atual não há cópia e o retorno é vazio`() {
        assertEquals("", FileStateStore(directory).saveSafetyCopy("1"))
        assertEquals(emptyList<String>(), safetyNames())
    }

    @Test
    fun `carimbo da cópia é monotônico mesmo com relógio voltando`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("a"))
        assertEquals("state.pre-restore.500.json", store.saveSafetyCopy("500"))
        assertEquals("state.pre-restore.501.json", store.saveSafetyCopy("100"))
        assertEquals("state.pre-restore.900.json", store.saveSafetyCopy("900"))
    }

    @Test
    fun `descarte mantém só as três mais recentes e só quando chamado`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("a"))
        for (stamp in listOf("100", "200", "300", "400")) store.saveSafetyCopy(stamp)
        assertEquals(4, safetyNames().size)
        assertTrue(store.pruneSafetyCopies())
        assertEquals(listOf("state.pre-restore.200.json", "state.pre-restore.300.json", "state.pre-restore.400.json"), safetyNames())
        assertTrue(store.pruneSafetyCopies())
        assertEquals(3, safetyNames().size)
    }

    @Test
    fun `descartar cópia aceita só nomes de cópia de segurança`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("a"))
        store.saveSafetyCopy("7")
        for (name in listOf("state.json", "../state.json", "state.pre-restore.7.json/../state.json", "state.backup.7.json", "")) {
            assertFalse(name, store.discardSafetyCopy(name))
        }
        assertEquals(LoadResult.Found("a"), store.load())
        assertTrue(store.discardSafetyCopy("state.pre-restore.7.json"))
        assertEquals(emptyList<String>(), safetyNames())
        assertTrue(store.discardSafetyCopy("state.pre-restore.7.json"))
    }

    @Test
    fun `leitura da cópia mais recente`() {
        val store = FileStateStore(directory)
        assertEquals(SafetyCopyResult.Missing, store.loadLatestSafetyCopy())
        assertTrue(store.save("primeiro"))
        store.saveSafetyCopy("10")
        assertTrue(store.save("segundo"))
        store.saveSafetyCopy("9")
        File(directory, "state.pre-restore.abc.json").writeText("estranho")
        assertEquals(SafetyCopyResult.Found("state.pre-restore.11.json", 11, "segundo"), store.loadLatestSafetyCopy())
    }

    @Test
    fun `diretório ausente não tem cópia`() {
        assertEquals(SafetyCopyResult.Missing, FileStateStore(File(directory, "nao-existe")).loadLatestSafetyCopy())
    }

    @Test
    fun `falha ao ler a cópia é Failed`() {
        assertTrue(File(directory, "state.pre-restore.5.json").mkdir())
        assertTrue(FileStateStore(directory).loadLatestSafetyCopy() is SafetyCopyResult.Failed)
    }

    @Test
    fun `falha ao gravar a cópia retorna null e preserva as anteriores`() {
        assertTrue(FileStateStore(directory).save("a"))
        FileStateStore(directory).saveSafetyCopy("1")
        val failing = FileStateStore(directory, writer = { _, _ -> throw IOException("falha simulada") })
        assertNull(failing.saveSafetyCopy("2"))
        assertEquals(listOf("state.pre-restore.1.json"), safetyNames())
        assertTrue(leftoverTempFiles().isEmpty())
        for (timestamp in listOf("", "x", "1".repeat(21))) assertNull(timestamp, failing.saveSafetyCopy(timestamp))
    }
}

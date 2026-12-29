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
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

class HistoryFilesTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val directory: File get() = folder.root
    private fun file(name: String) = File(directory, name)
    private fun names() = directory.list().orEmpty().sorted()
    private fun pointer(history: String?) =
        """{"schemaVersion":3,"historyFile":${history?.let { "\"$it\"" } ?: "null"},"historySessions":1,"plans":[]}"""

    private fun moverFailingFor(name: String) = FileMover { source: Path, target: Path ->
        if (target.fileName.toString() == name) throw IOException("rename falhou")
        Files.move(source, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    @Test
    fun `histórico grava e lê UTF-8 e recusa nome já existente`() {
        val store = FileStateStore(directory)
        assertEquals(LoadResult.Missing, store.loadHistory("history.1.json"))
        assertTrue(store.saveHistory("history.1.json", """{"sessions":["Elevação"]}"""))
        assertFalse(store.saveHistory("history.1.json", "outro"))
        assertEquals(LoadResult.Found("""{"sessions":["Elevação"]}"""), store.loadHistory("history.1.json"))
    }

    @Test
    fun `nomes fora do padrão são recusados sem tocar em arquivos`() {
        val store = FileStateStore(directory)
        assertTrue(store.save("estado"))
        for (name in listOf("state.json", "../history.1.json", "history.1.json.tmp", "history..json", "history.1234567890123456789.json", "history.1.json/x")) {
            assertFalse(name, store.saveHistory(name, "x"))
            assertTrue(name, store.loadHistory(name) is LoadResult.Failed)
        }
        assertEquals(listOf(STATE_FILE_NAME), names())
        assertEquals(LoadResult.Found("estado"), store.load())
    }

    @Test
    fun `limite do histórico vale na gravação e na leitura`() {
        val store = FileStateStore(directory, maxHistoryBytes = 16)
        assertTrue(store.saveHistory("history.1.json", "x".repeat(16)))
        assertFalse(store.saveHistory("history.2.json", "x".repeat(17)))
        assertFalse(store.saveHistory("history.3.json", "é".repeat(9)))
        file("history.4.json").writeText("y".repeat(17))
        assertEquals(LoadResult.Failed("TooLarge"), store.loadHistory("history.4.json"))
        assertFalse(file("history.2.json").exists() || file("history.3.json").exists())
    }

    @Test
    fun `falha ao escrever o histórico novo não deixa arquivo nem muda o estado`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "antigo"))
        assertTrue(store.save(pointer("history.1.json")))
        val failing = FileStateStore(directory, writer = { output, bytes ->
            output.write(bytes, 0, bytes.size / 2)
            throw IOException("disco cheio simulado")
        })
        assertFalse(failing.saveHistory("history.2.json", "novo histórico"))
        assertEquals(listOf("history.1.json", STATE_FILE_NAME), names())
        assertEquals(LoadResult.Found(pointer("history.1.json")), store.load())
    }

    @Test
    fun `falha no rename do histórico novo não deixa arquivo nem muda o estado`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "antigo"))
        assertTrue(store.save(pointer("history.1.json")))
        assertFalse(FileStateStore(directory, mover = moverFailingFor("history.2.json")).saveHistory("history.2.json", "novo"))
        assertEquals(listOf("history.1.json", STATE_FILE_NAME), names())
    }

    @Test
    fun `falha ao gravar o estado depois do histórico novo mantém o par anterior e a coleta remove o órfão`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "antigo"))
        assertTrue(store.save(pointer("history.1.json")))
        val failingState = FileStateStore(directory, mover = moverFailingFor(STATE_FILE_NAME))
        assertTrue(failingState.saveHistory("history.2.json", "novo"))
        assertFalse(failingState.save(pointer("history.2.json")))
        assertEquals(LoadResult.Found(pointer("history.1.json")), store.load())
        assertEquals(LoadResult.Found("antigo"), store.loadHistory("history.1.json"))
        assertTrue(store.collectHistoryGarbage())
        assertEquals(listOf("history.1.json", STATE_FILE_NAME), names())
    }

    @Test
    fun `troca completa e coleta deixam só o histórico referenciado`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "antigo"))
        assertTrue(store.save(pointer("history.1.json")))
        assertTrue(store.saveHistory("history.2.json", "novo"))
        assertTrue(store.save(pointer("history.2.json")))
        assertEquals(listOf("history.1.json", "history.2.json", STATE_FILE_NAME), names())
        assertTrue(store.collectHistoryGarbage())
        assertEquals(listOf("history.2.json", STATE_FILE_NAME), names())
    }

    @Test
    fun `coleta preserva histórico referenciado por cópia de segurança e remove temporários`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "antigo"))
        assertTrue(store.save(pointer("history.1.json")))
        assertEquals("state.pre-restore.10.json", store.saveSafetyCopy("10"))
        assertTrue(store.saveHistory("history.2.json", "restaurado"))
        assertTrue(store.save(pointer("history.2.json")))
        file("history.3.json").writeText("órfão")
        file("history.4.json.tmp").writeText("resto")
        file("state.backup.9.history.5.json").writeText("arquivado")
        assertTrue(store.collectHistoryGarbage())
        assertEquals(
            listOf("history.1.json", "history.2.json", "state.backup.9.history.5.json", STATE_FILE_NAME, "state.pre-restore.10.json"),
            names(),
        )
    }

    @Test
    fun `coleta aborta sem estado, com estado ilegível ou com cópia ilegível`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "a"))
        assertFalse(store.collectHistoryGarbage())
        assertTrue(file(STATE_FILE_NAME).mkdir())
        assertFalse(store.collectHistoryGarbage())
        assertTrue(file(STATE_FILE_NAME).delete())
        assertTrue(store.save(pointer(null)))
        assertTrue(file("state.pre-restore.3.json").mkdir())
        assertFalse(store.collectHistoryGarbage())
        assertTrue(file("history.1.json").exists())
    }

    @Test
    fun `cópia pré-v3 guarda o estado legado uma única vez`() {
        val store = FileStateStore(directory)
        assertEquals("", store.savePreV3Copy())
        assertTrue(store.save("""{"schemaVersion":2}"""))
        assertEquals(PRE_V3_FILE_NAME, store.savePreV3Copy())
        assertTrue(store.save(pointer(null)))
        assertEquals(PRE_V3_FILE_NAME, store.savePreV3Copy())
        assertEquals("""{"schemaVersion":2}""", file(PRE_V3_FILE_NAME).readText())
        assertTrue(store.pruneSafetyCopies())
        assertTrue(store.collectHistoryGarbage())
        assertTrue(file(PRE_V3_FILE_NAME).exists())
    }

    @Test
    fun `falha ao gravar a cópia pré-v3 retorna null sem tocar no estado`() {
        assertTrue(FileStateStore(directory).save("""{"schemaVersion":2}"""))
        assertNull(FileStateStore(directory, mover = moverFailingFor(PRE_V3_FILE_NAME)).savePreV3Copy())
        assertFalse(file(PRE_V3_FILE_NAME).exists())
        assertEquals(LoadResult.Found("""{"schemaVersion":2}"""), FileStateStore(directory).load())
    }

    @Test
    fun `guardar cópia de dado corrompido leva os históricos para nomes fora da coleta`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "h1"))
        assertTrue(store.saveHistory("history.2.json", "h2"))
        assertTrue(store.save("corrompido"))
        assertEquals("state.backup.77.json", store.archiveCorrupted("77"))
        assertEquals(listOf("state.backup.77.history.1.json", "state.backup.77.history.2.json", "state.backup.77.json"), names())
        assertEquals("h1", file("state.backup.77.history.1.json").readText())
        assertTrue(store.save(pointer(null)))
        assertTrue(store.collectHistoryGarbage())
        assertTrue(file("state.backup.77.history.2.json").exists())
    }

    @Test
    fun `falha ao mover histórico no arquivamento preserva o estado e não sobrescreve nada`() {
        val store = FileStateStore(directory)
        assertTrue(store.saveHistory("history.1.json", "h1"))
        assertTrue(store.save("corrompido"))
        assertNull(FileStateStore(directory, mover = { source, target ->
            if (target.fileName.toString().contains("history")) throw IOException("rename falhou")
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        }).archiveCorrupted("5"))
        assertEquals(LoadResult.Found("corrompido"), store.load())
        assertEquals("h1", file("history.1.json").readText())

        file("state.backup.6.history.1.json").writeText("existente")
        assertNull(store.archiveCorrupted("6"))
        assertEquals("existente", file("state.backup.6.history.1.json").readText())
        assertEquals(LoadResult.Found("corrompido"), store.load())
    }
}

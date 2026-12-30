package br.app.konglift

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream

class PickedFilesTest {
    @get:Rule val temp = TemporaryFolder()

    private val content = ByteArray(7561) { (it % 251).toByte() }

    private class Source(
        override val displayName: String?,
        private val bytes: ByteArray,
        private val announced: Int,
        private val chunk: Int = Int.MAX_VALUE,
    ) : PickedSource {
        override fun open(): InputStream {
            return object : ByteArrayInputStream(bytes) {
                override fun available(): Int = announced

                override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, minOf(len, chunk))
            }
        }
    }

    private fun copier(limit: Long = PICKED_COPY_LIMIT) = PickedFileCopier(temp.root.resolve("picked"), limit)

    @Test
    fun `cópia preserva todos os bytes sem depender do tamanho anunciado`() {
        val files = copier()
        for (announced in listOf(0, content.size / 2, content.size + 5000, -1)) {
            val copy = files.copy(Source("konglift-backup.json", content, announced, chunk = 1000))
            assertArrayEquals("anunciado $announced", content, copy.readBytes())
            assertEquals("konglift-backup.json", copy.name)
        }
    }

    @Test
    fun `arquivo realmente vazio vira cópia vazia`() {
        val copy = copier().copy(Source("vazio.json", ByteArray(0), 0))
        assertEquals(0L, copy.length())
    }

    @Test
    fun `arquivo acima do limite é copiado só até um byte além dele`() {
        val big = ByteArray(5000) { 7 }
        val copy = copier(limit = 1001).copy(Source("grande.json", big, 0))
        assertEquals(1001L, copy.length())
        val exact = copier(limit = 5000).copy(Source("exato.json", big, 0))
        assertEquals(5000L, exact.length())
    }

    @Test
    fun `limite padrão é um byte além do maior backup aceito`() {
        assertEquals(MAX_BACKUP_BYTES + 1L, PICKED_COPY_LIMIT)
    }

    @Test
    fun `cada cópia apaga a anterior e liberar apaga tudo`() {
        val files = copier()
        val first = files.copy(Source("a.json", content, 0))
        val second = files.copy(Source("b.json", content, 0))
        assertFalse(first.exists())
        assertTrue(second.exists())
        files.clear()
        assertFalse(second.exists())
        assertEquals(0, second.parentFile!!.parentFile!!.list()!!.size)
    }

    @Test
    fun `falha de leitura não deixa cópia parcial`() {
        val files = copier()
        val failing =
            object : PickedSource {
                override val displayName = "falha.json"

                override fun open(): InputStream =
                    object : InputStream() {
                        private var sent = 0

                        override fun read(): Int = if (sent++ < 10) 65 else throw IOException("provedor caiu")
                    }
            }
        val error = runCatching { files.copy(failing) }.exceptionOrNull()
        assertTrue(error is IOException)
        assertEquals(0, temp.root.resolve("picked").walk().count { it.isFile })
    }

    @Test
    fun `nome do arquivo não escapa da pasta da cópia`() {
        assertEquals("arquivo", safePickedName(null))
        assertEquals("arquivo", safePickedName("  "))
        assertEquals("arquivo", safePickedName(".."))
        assertEquals("_.._etc_passwd", safePickedName("/../etc/passwd"))
        assertEquals("a_b.json", safePickedName("a\\b.json"))
        assertEquals(120, safePickedName("x".repeat(300)).length)
    }
}

package br.app.konglift

import org.junit.Assert.assertEquals
import org.junit.Test

class StorageEnvelopeTest {
    @Test
    fun `arquivo ausente`() {
        assertEquals("""{"found":false}""", StorageEnvelope.encode(LoadResult.Missing))
    }

    @Test
    fun `conteúdo encontrado é escapado como string JSON`() {
        val content = "{\"a\":\"b\\c\"}\n\t\u0001–é"
        assertEquals(
            """{"found":true,"content":"{\"a\":\"b\\c\"}\u000a\u0009\u0001–é"}""",
            StorageEnvelope.encode(LoadResult.Found(content)),
        )
    }

    @Test
    fun `falha de leitura`() {
        assertEquals("""{"error":"IOException"}""", StorageEnvelope.encode(LoadResult.Failed("IOException")))
    }

    @Test
    fun `cópia de segurança ausente, encontrada e com falha`() {
        assertEquals("""{"found":false}""", StorageEnvelope.encode(SafetyCopyResult.Missing))
        assertEquals(
            """{"found":true,"name":"state.pre-restore.12.json","timestamp":12,"content":"{\"a\":1}"}""",
            StorageEnvelope.encode(SafetyCopyResult.Found("state.pre-restore.12.json", 12, """{"a":1}""")),
        )
        assertEquals("""{"error":"IOException"}""", StorageEnvelope.encode(SafetyCopyResult.Failed("IOException")))
    }

    @Test
    fun `separadores de linha Unicode são escapados para uso em script`() {
        assertEquals("\"a\\u2028b\\u2029c\"", StorageEnvelope.quote("a\u2028b\u2029c"))
    }
}

package br.app.meutreino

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
}

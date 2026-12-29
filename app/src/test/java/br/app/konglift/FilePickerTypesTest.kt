package br.app.konglift

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class FilePickerTypesTest {
    @Test
    fun `importar plano continua restrito a HTML`() {
        assertArrayEquals(arrayOf("text/html"), FilePickerTypes.mimeTypesFor(arrayOf("text/html")))
    }

    @Test
    fun `sem tipo declarado usa HTML`() {
        assertArrayEquals(arrayOf("text/html"), FilePickerTypes.mimeTypesFor(null))
        assertArrayEquals(arrayOf("text/html"), FilePickerTypes.mimeTypesFor(arrayOf("", " ")))
    }

    @Test
    fun `restaurar backup libera qualquer tipo, separado ou junto por vírgula`() {
        assertArrayEquals(arrayOf("*/*"), FilePickerTypes.mimeTypesFor(arrayOf("application/json", ".json")))
        assertArrayEquals(arrayOf("*/*"), FilePickerTypes.mimeTypesFor(arrayOf("application/json,.json")))
        assertArrayEquals(arrayOf("*/*"), FilePickerTypes.mimeTypesFor(arrayOf(".JSON")))
    }

    @Test
    fun `extensões sem tipo MIME são descartadas`() {
        assertArrayEquals(arrayOf("text/html"), FilePickerTypes.mimeTypesFor(arrayOf(".html", "text/html", "text/html")))
        assertArrayEquals(arrayOf("text/html"), FilePickerTypes.mimeTypesFor(arrayOf(".html")))
    }
}

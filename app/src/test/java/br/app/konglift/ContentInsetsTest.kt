package br.app.konglift

import org.junit.Assert.assertEquals
import org.junit.Test

class ContentInsetsTest {
    @Test
    fun `teclado fechado usa as barras do sistema`() {
        assertEquals(ContentPadding(0, 63, 0, 48), contentPadding(0, 63, 0, 48, imeBottom = 0))
    }

    @Test
    fun `teclado aberto empurra o conteúdo para cima da altura do teclado`() {
        assertEquals(ContentPadding(0, 63, 0, 820), contentPadding(0, 63, 0, 48, imeBottom = 820))
    }

    @Test
    fun `laterais e topo vêm das barras e do recorte`() {
        assertEquals(ContentPadding(90, 0, 24, 30), contentPadding(90, 0, 24, 30, imeBottom = 10))
    }
}

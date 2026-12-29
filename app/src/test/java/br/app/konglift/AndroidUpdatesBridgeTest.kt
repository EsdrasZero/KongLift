package br.app.konglift

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidUpdatesBridgeTest {
    @Test
    fun `abre sempre a URL fixa da página de versões`() {
        val opened = mutableListOf<String>()
        val bridge = AndroidUpdatesBridge("1.2.0") { url -> opened.add(url) }
        assertTrue(bridge.openReleasesPage())
        assertTrue(bridge.openReleasesPage())
        assertEquals(listOf(RELEASES_URL, RELEASES_URL), opened)
        assertEquals("https://github.com/EsdrasZero/KongLift/releases/latest", RELEASES_URL)
    }

    @Test
    fun `sem navegador o retorno é false`() {
        assertFalse(AndroidUpdatesBridge("1.2.0") { false }.openReleasesPage())
    }

    @Test
    fun `versão instalada vem do pacote`() {
        assertEquals("1.2.0", AndroidUpdatesBridge("1.2.0") { true }.installedVersion())
        assertEquals("", AndroidUpdatesBridge("") { true }.installedVersion())
    }
}

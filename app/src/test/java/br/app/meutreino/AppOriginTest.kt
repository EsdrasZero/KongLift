package br.app.meutreino

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppOriginTest {
    @Test
    fun `URL inicial usa a origem do WebViewAssetLoader`() {
        assertEquals("https://appassets.androidplatform.net/assets/index.html", AppOrigin.START_URL)
    }

    @Test
    fun `somente https na origem appassets é do app`() {
        assertTrue(AppOrigin.isAppUrl("https", "appassets.androidplatform.net"))
        assertFalse(AppOrigin.isAppUrl("http", "appassets.androidplatform.net"))
        assertFalse(AppOrigin.isAppUrl("https", "appassets.androidplatform.net.evil.example"))
        assertFalse(AppOrigin.isAppUrl("https", "example.com"))
        assertFalse(AppOrigin.isAppUrl("file", null))
        assertFalse(AppOrigin.isAppUrl(null, null))
    }

    @Test
    fun `módulos js recebem text-javascript e demais tipos ficam com o asset loader`() {
        assertEquals("text/javascript", AppOrigin.mimeTypeOverride("/assets/app.js"))
        assertEquals("text/javascript", AppOrigin.mimeTypeOverride("/assets/MAIN.JS"))
        assertNull(AppOrigin.mimeTypeOverride("/assets/index.html"))
        assertNull(AppOrigin.mimeTypeOverride("/assets/style.css"))
        assertNull(AppOrigin.mimeTypeOverride("/assets/app.json"))
        assertNull(AppOrigin.mimeTypeOverride(null))
    }
}

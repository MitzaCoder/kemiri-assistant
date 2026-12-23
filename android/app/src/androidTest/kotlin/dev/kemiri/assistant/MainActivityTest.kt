package dev.kemiri.assistant

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MainActivityTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun showsTheStartPage() {
        // The orb and the aurora animate forever, so Compose never idles on its own.
        compose.mainClock.autoAdvance = false
        compose.mainClock.advanceTimeBy(1_000)
        // The composer shows whether or not the server answers.
        val placeholder = compose.activity.getString(R.string.placeholder)
        compose.onNodeWithText(placeholder).assertIsDisplayed()
    }
}

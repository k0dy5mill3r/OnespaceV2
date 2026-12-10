package app.onespace

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.SQLiteMode
import androidx.compose.ui.geometry.Offset

/**
 * Drives the real app end to end on Robolectric: every main feature is opened, used,
 * and checked.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
class AppFlowTest {
    @get:Rule val rule = createAndroidComposeRule<MainActivity>()

    @Suppress("UNUSED_PARAMETER")
    private fun shot(name: String) {
        rule.waitForIdle()
        rule.onRoot().assertExists()
    }

    private fun waitText(text: String, substring: Boolean = false) =
        rule.waitUntil(10_000) { rule.onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty() }

    @Test fun walkThroughEveryFeature() {
        rule.mainClock.autoAdvance = true
        waitText("Today's schedule")
        rule.onNodeWithText("Connect Google Calendar").assertExists()
        shot("01_today")

        // Notes: notebooks with pages inside, seeded on first run.
        rule.onNodeWithText("Notes").performClick()
        waitText("Recently edited")
        rule.onAllNodesWithContentDescription("Show pages inside").onFirst().performClick()
        waitText("Home projects")
        shot("02_notes_tree")
        rule.onAllNodesWithText("Welcome to Onespace").onFirst().performClick()
        waitText("Typing shortcuts")
        shot("04_note")

        // Handwrite on the same infinite note.
        rule.onNodeWithText("Draw").performClick()
        rule.onRoot().performTouchInput {
            swipe(Offset(centerX - 250, centerY - 200), Offset(centerX + 200, centerY - 120), 400)
            swipe(Offset(centerX - 250, centerY), Offset(centerX + 150, centerY + 160), 400)
        }
        rule.onNodeWithContentDescription("Undo").assertExists()
        shot("05_note_ink")
        rule.onNodeWithText("Type").performClick()
        rule.onAllNodesWithText("Home projects").onFirst().performClick()
        waitText("Paint the guest room")
        shot("06_sub_note")
        rule.onNodeWithContentDescription("Back").performClick()
        rule.onNodeWithContentDescription("Back").performClick()

        // Lasso and text box tools are in the draw toolbar.
        rule.onNodeWithText("Draw").performClick()
        rule.onNodeWithContentDescription("Lasso select").assertExists()
        rule.onNodeWithContentDescription("Text box").assertExists()
        rule.onNodeWithText("Type").performClick()

        // Calendar asks for access before showing anything.
        rule.onNodeWithText("Calendar").performClick()
        waitText("Allow calendar access")
        shot("07_calendar")

        // Countdowns live in the Calendar tab
        rule.onNodeWithText("Countdowns").performClick()
        waitText("Add a countdown")
        rule.onNodeWithText("Add a countdown").performClick()
        waitText("New countdown")
        rule.onNodeWithText("🎂  Birthday").performClick()
        rule.onNodeWithText("Save").performClick()
        waitText("Birthday")
        shot("08_countdowns")

        // Upkeep
        rule.onNodeWithText("Upkeep").performClick()
        waitText("Quick start")
        rule.onNodeWithText("Replace HVAC filter").performClick()
        rule.onNodeWithText("Test smoke & CO alarms").performClick()
        waitText("Due today")
        shot("09_upkeep")
        rule.onAllNodesWithText("Done").onFirst().performClick()
        waitText("Logged", substring = true)
        rule.onNodeWithText("History").performClick()
        waitText("Maintenance", substring = true)
        shot("10_upkeep_history")

        rule.onNodeWithText("Today").performClick()
        waitText("Birthday", substring = true)
        shot("11_today_filled")
    }
}

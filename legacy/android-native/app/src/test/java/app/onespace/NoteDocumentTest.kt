package app.onespace

import app.onespace.data.db.BlockType
import app.onespace.data.transfer.DocPart
import app.onespace.data.transfer.NoteDoc
import app.onespace.data.transfer.toDocx
import app.onespace.data.transfer.toHtml
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class NoteDocumentTest {
    private val doc = NoteDoc(
        title = "Kitchen <remodel> & plan", icon = "🏠", tint = 0xE0567A, path = "Home › Projects", dateLine = "Edited Dec 6, 2026",
        parts = listOf(
            DocPart.Line(BlockType.H1, "Budget"),
            DocPart.Line(BlockType.PARAGRAPH, "Plain text line"),
            DocPart.Line(BlockType.H2, "Materials"),
            DocPart.Line(BlockType.BULLET, "Tile"),
            DocPart.Line(BlockType.BULLET, "Grout", indent = 1),
            DocPart.Line(BlockType.NUMBERED, "Measure", number = 1),
            DocPart.Line(BlockType.NUMBERED, "Order", number = 2),
            DocPart.Line(BlockType.TODO, "Call plumber", checked = true),
            DocPart.Line(BlockType.TODO, "Pick paint"),
            DocPart.Line(BlockType.QUOTE, "Measure twice"),
            DocPart.Line(BlockType.CALLOUT, "Permit needed", colored = true),
            DocPart.Line(BlockType.CODE, "line 1\nline 2"),
            DocPart.Line(BlockType.DIVIDER, ""),
            DocPart.Line(BlockType.H3, "Notes", colored = true),
            DocPart.Link("https://example.com/a?b=1&c=2", "https://example.com/a?b=1&c=2"),
        ),
        extras = listOf(DocPart.Line(BlockType.PARAGRAPH, "A text box")),
    )

    @Test fun writesPictures() {
        val out = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAIAAABM5OhcAAABGklEQVR4nO3SQQkAIADAQDuZ1rRawiHIwQXYY2OvCdeN5wV8yVgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXCWCSMRcJYJIxFwlgkjEXiACBXG5WrLDEkAAAAAElFTkSuQmCC")
        val pic = app.onespace.data.transfer.DocImage(out, "png", 200, 100, 200f)
        val withPics = doc.copy(parts = doc.parts + DocPart.Picture(pic), handwriting = pic)
        File(System.getProperty("java.io.tmpdir"), "onespace-pics.docx").writeBytes(withPics.toDocx())
    }

    @Test fun writesDocxAndHtml() {
        val bytes = doc.toDocx()
        File(System.getProperty("java.io.tmpdir"), "onespace-test.docx").writeBytes(bytes)
        assertTrue(bytes.size > 1000)
        val html = doc.toHtml()
        File(System.getProperty("java.io.tmpdir"), "onespace-test.html").writeText(html)
        assertTrue("&lt;remodel&gt;" in html)
    }
}

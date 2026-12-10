package app.onespace.ui.plan.projects

import app.onespace.ui.plan.label
import app.onespace.ui.plan.reminders.label

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import app.onespace.data.db.ExpenseCategory
import app.onespace.data.db.PhotoKind

fun ExpenseCategory.label() = when (this) {
    ExpenseCategory.MATERIALS -> "Materials"
    ExpenseCategory.LABOR -> "Labor"
    ExpenseCategory.TOOLS -> "Tools"
    ExpenseCategory.PERMITS -> "Permits"
    ExpenseCategory.DELIVERY -> "Delivery"
    ExpenseCategory.OTHER -> "Other"
}

fun ExpenseCategory.emoji() = when (this) {
    ExpenseCategory.MATERIALS -> "🧱"
    ExpenseCategory.LABOR -> "👷"
    ExpenseCategory.TOOLS -> "🧰"
    ExpenseCategory.PERMITS -> "📋"
    ExpenseCategory.DELIVERY -> "🚚"
    ExpenseCategory.OTHER -> "🧾"
}

fun PhotoKind.label() = when (this) {
    PhotoKind.BEFORE -> "Before"
    PhotoKind.PROGRESS -> "Progress"
    PhotoKind.AFTER -> "After"
    PhotoKind.PURCHASED -> "Purchased"
    PhotoKind.RECEIPT -> "Receipt"
    PhotoKind.NONE -> "No tag"
}

package app.onespace.util

import java.util.UUID

fun newId(): String = UUID.randomUUID().toString()

fun now(): Long = System.currentTimeMillis()

/** Outlives screens; used to finish saving after a screen's ViewModel is cleared. */
val flushScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)

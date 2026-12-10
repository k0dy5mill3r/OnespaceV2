package app.onespace.ui.countdown

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.Repeat
import app.onespace.data.repo.CountdownRepository
import app.onespace.data.repo.nextOccurrence
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class CountdownUi(val entity: CountdownEntity, val next: Long, val past: Boolean)

class CountdownViewModel(private val repo: CountdownRepository) : ViewModel() {
    val items: StateFlow<List<CountdownUi>?> = repo.all.map { list ->
        val now = System.currentTimeMillis()
        list.map { c ->
            val next = c.nextOccurrence(now)
            CountdownUi(c, next, c.repeat == Repeat.NONE && next < now)
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun save(c: CountdownEntity) = viewModelScope.launch { repo.save(c) }
    fun delete(c: CountdownEntity) = viewModelScope.launch { repo.delete(c) }
}

data class Remaining(val days: Long, val hours: Long, val minutes: Long, val seconds: Long, val past: Boolean)

fun remaining(target: Long, now: Long): Remaining {
    val diff = target - now
    val past = diff < 0
    var s = kotlin.math.abs(diff) / 1000
    val d = s / 86_400; s %= 86_400
    val h = s / 3_600; s %= 3_600
    val m = s / 60; s %= 60
    return Remaining(d, h, m, s, past)
}

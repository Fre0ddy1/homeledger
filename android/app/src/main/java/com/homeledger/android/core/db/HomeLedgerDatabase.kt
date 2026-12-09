package com.homeledger.android.core.db

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(
    tableName = "pending_captures",
    indices = [Index("status"), Index("createdAtMs")]
)
data class PendingCaptureEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val ledgerId: Long,
    val packageName: String,
    val sourceLabel: String,
    val rawTitle: String,
    val rawText: String,
    val txnType: String,               // expense / income / transfer / refund
    val amountCents: Long,
    val currency: String = "CNY",
    val merchant: String,
    val accountHint: String,
    val accountId: Long? = null,
    val categoryName: String? = null,
    val categoryId: Long? = null,
    val note: String,
    val txnDate: String,
    val txnTime: String?,
    val confidence: Float,
    val reason: String,                // 高置信自动入账 / 疑似多通道重复 / 转账或还款需确认 / 低置信度等
    val status: String,                // PENDING / AUTO_POSTED / APPROVED / DISMISSED / MERGED_DUPLICATE / UNDONE
    val dedupKey: String,
    val remoteTxnId: Long? = null,
    val createdAtMs: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "sync_queue",
    indices = [Index(value = ["clientDedupKey"], unique = true), Index("status")]
)
data class SyncQueueEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val ledgerId: Long,
    val clientDedupKey: String,
    val actionType: String,            // CREATE_TXN / DELETE_TXN
    val payloadJson: String,
    val captureId: Long? = null,
    val status: String = "QUEUED",     // QUEUED / SYNCING / DONE / FAILED
    val retryCount: Int = 0,
    val lastError: String? = null,
    val createdAtMs: Long = System.currentTimeMillis(),
    val updatedAtMs: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "dedup_fingerprints",
    indices = [Index("createdAtMs"), Index("amountCents")]
)
data class DedupFingerprintEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val ledgerId: Long,
    val amountCents: Long,
    val direction: String,
    val packageName: String,
    val rawHash: String,
    val linkedCaptureId: Long? = null,
    val linkedTxnId: Long? = null,
    val createdAtMs: Long = System.currentTimeMillis()
)

@Dao
interface PendingCaptureDao {
    @Query("SELECT * FROM pending_captures ORDER BY createdAtMs DESC LIMIT 200")
    fun observeAll(): Flow<List<PendingCaptureEntity>>

    @Query("SELECT * FROM pending_captures WHERE status = 'PENDING' ORDER BY createdAtMs DESC")
    fun observePending(): Flow<List<PendingCaptureEntity>>

    @Query("SELECT COUNT(*) FROM pending_captures WHERE status IN ('PENDING', 'QUEUED_SYNC')")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT * FROM pending_captures WHERE id = :id LIMIT 1")
    suspend fun getById(id: Long): PendingCaptureEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(entity: PendingCaptureEntity): Long

    @Query("UPDATE pending_captures SET status = :status, remoteTxnId = :remoteTxnId WHERE id = :id")
    suspend fun updateStatus(id: Long, status: String, remoteTxnId: Long? = null)

    @Query("UPDATE pending_captures SET status = :status, reason = :reason WHERE id = :id")
    suspend fun updateStatusAndReason(id: Long, status: String, reason: String)

    @Query("UPDATE pending_captures SET accountId = :accountId, accountHint = :accountHint, reason = :reason WHERE id = :id")
    suspend fun upgradeFundingAccount(id: Long, accountId: Long?, accountHint: String, reason: String)

    @Query(
        "UPDATE pending_captures SET txnType = :type, amountCents = :amountCents, merchant = :merchant, " +
            "accountId = :accountId, categoryId = :categoryId, note = :note, status = :status WHERE id = :id"
    )
    suspend fun updateEdited(
        id: Long,
        type: String,
        amountCents: Long,
        merchant: String,
        accountId: Long?,
        categoryId: Long?,
        note: String,
        status: String
    )
}

@Dao
interface SyncQueueDao {
    @Query("SELECT * FROM sync_queue WHERE status IN ('QUEUED', 'FAILED') ORDER BY createdAtMs ASC")
    suspend fun getPendingItems(): List<SyncQueueEntity>

    @Query("SELECT * FROM sync_queue ORDER BY createdAtMs DESC LIMIT 100")
    fun observeAll(): Flow<List<SyncQueueEntity>>

    @Query("SELECT COUNT(*) FROM sync_queue WHERE status IN ('QUEUED', 'FAILED')")
    fun observePendingCount(): Flow<Int>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun enqueue(item: SyncQueueEntity): Long

    @Query("UPDATE sync_queue SET status = :status, retryCount = :retryCount, lastError = :error, updatedAtMs = :now WHERE id = :id")
    suspend fun updateState(id: Long, status: String, retryCount: Int, error: String?, now: Long = System.currentTimeMillis())

    @Query("DELETE FROM sync_queue WHERE status = 'DONE' AND updatedAtMs < :beforeMs")
    suspend fun pruneDone(beforeMs: Long)
}

@Dao
interface DedupFingerprintDao {
    @Query("SELECT * FROM dedup_fingerprints WHERE createdAtMs >= :sinceMs ORDER BY createdAtMs DESC")
    suspend fun recentSince(sinceMs: Long): List<DedupFingerprintEntity>

    @Insert
    suspend fun insert(entity: DedupFingerprintEntity): Long

    @Query("DELETE FROM dedup_fingerprints WHERE createdAtMs < :beforeMs")
    suspend fun pruneOlderThan(beforeMs: Long)
}

@Database(
    entities = [PendingCaptureEntity::class, SyncQueueEntity::class, DedupFingerprintEntity::class],
    version = 1,
    exportSchema = false
)
abstract class HomeLedgerDatabase : RoomDatabase() {
    abstract fun pendingCaptureDao(): PendingCaptureDao
    abstract fun syncQueueDao(): SyncQueueDao
    abstract fun dedupFingerprintDao(): DedupFingerprintDao

    companion object {
        fun build(context: Context): HomeLedgerDatabase =
            Room.databaseBuilder(context, HomeLedgerDatabase::class.java, "homeledger_android.db")
                .fallbackToDestructiveMigration()
                .build()
    }
}

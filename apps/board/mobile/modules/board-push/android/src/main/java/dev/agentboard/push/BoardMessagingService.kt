package dev.agentboard.push

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

// FCM drops the queue past 100 messages for an offline phone, and expo reports the drop only to running JS listeners.
class BoardMessagingService : ExpoFirebaseMessagingService() {
  override fun onDeletedMessages() {
    super.onDeletedMessages()
    // expo tags the notification with the message id, so a second drop replaces this one.
    onMessageReceived(
      RemoteMessage.Builder(MISSED_ID)
        .setMessageId(MISSED_ID)
        .setData(
          mapOf(
            "title" to "You missed some board events",
            "message" to "Open For you to see what needs you.",
            "channelId" to "board-alerts",
            "route" to "foryou",
          ),
        )
        .build(),
    )
  }

  private companion object {
    const val MISSED_ID = "agentboard-missed"
  }
}

package dev.agentboard.push

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

// FCM drops every queued message past 100 for an offline phone. Expo tells only running JS, and none runs after a boot.
class BoardMessagingService : ExpoFirebaseMessagingService() {
  override fun onDeletedMessages() {
    super.onDeletedMessages()
    // Shown like a desktop event. The fixed id makes a second drop replace this notification.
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

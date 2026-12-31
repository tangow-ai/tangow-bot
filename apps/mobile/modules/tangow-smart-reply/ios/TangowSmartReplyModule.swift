import ExpoModulesCore
import UIKit

struct ConversationEntry: Record {
  @Field var id: String = ""
  @Field var text: String = ""
  @Field var senderId: String = ""
  /** Milliseconds since 1970. */
  @Field var sentAt: Double = 0
}

struct Conversation: Record {
  @Field var threadId: String = ""
  @Field var selfId: String = ""
  @Field var entries: [ConversationEntry] = []
  @Field var names: [String: String] = [:]
}

/// Hands a message field's conversation to the keyboard, so Apple Intelligence can offer
/// Smart Reply suggestions in the QuickType bar. Earlier iOS versions ignore it.
public class TangowSmartReplyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TangowSmartReply")

    // `nil` takes the conversation back from the field.
    AsyncFunction("setConversation") { (viewTag: Int, conversation: Conversation?) in
      guard #available(iOS 18.4, *) else { return }
      guard let view = self.appContext?.findView(withTag: viewTag, ofType: UIView.self),
            let field = Self.textView(in: view)
      else { return }
      let context = conversation.map(Self.context)
      field.conversationContext = context
      field.inputDelegate?.conversationContext(context, didChange: field)
    }.runOnQueue(.main)
  }

  /// React Native's text input component holds the UIKit text view as a subview.
  private static func textView(in view: UIView) -> UITextView? {
    if let textView = view as? UITextView { return textView }
    for subview in view.subviews {
      if let textView = textView(in: subview) { return textView }
    }
    return nil
  }

  @available(iOS 18.4, *)
  private static func context(_ conversation: Conversation) -> UIMessageConversationContext {
    let selfId = conversation.selfId
    // A reply goes to whoever wrote last; the person's own words went to the same people.
    let others = Set(conversation.entries.map(\.senderId).filter { $0 != selfId })
    let replyTo = conversation.entries.last { $0.senderId != selfId }.map { Set([$0.senderId]) } ?? others
    let context = UIMessageConversationContext()
    context.threadIdentifier = conversation.threadId
    context.selfIdentifiers = [selfId]
    context.entries = conversation.entries.map { item in
      let entry = UIMessageConversationContext.MessageEntry()
      entry.entryIdentifier = item.id
      entry.text = item.text
      entry.senderIdentifier = item.senderId
      entry.primaryRecipientIdentifiers = item.senderId == selfId ? others : [selfId]
      entry.sentDate = Date(timeIntervalSince1970: item.sentAt / 1000)
      entry.wasSentBySelf = item.senderId == selfId
      entry.dataKind = .text
      return entry
    }
    context.responsePrimaryRecipientIdentifiers = replyTo
    context.participantNameByIdentifier = conversation.names.mapValues { name in
      var components = PersonNameComponents()
      components.givenName = name
      return components
    }
    return context
  }
}

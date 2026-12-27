import UIKit

struct ReplyContext: Decodable, Equatable {
  struct Entry: Decodable, Equatable {
    let id, text, senderId: String
    let sentAt: Double
  }
  let threadId, selfId: String
  let entries: [Entry]
  let names: [String: String]
  func keyboard() -> UIMessageConversationContext {
    // A reply goes to whoever wrote last; the person's own words went to the same people.
    let others = Set(entries.map(\.senderId).filter { $0 != selfId })
    let replyTo = entries.last { $0.senderId != selfId }.map { Set([$0.senderId]) } ?? others
    let context = UIMessageConversationContext()
    context.threadIdentifier = threadId
    context.selfIdentifiers = [selfId]
    context.entries = entries.map { item in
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
    context.participantNameByIdentifier = names.mapValues { name in
      var components = PersonNameComponents()
      components.givenName = name
      return components
    }
    return context
  }
}

extension FieldView {
  @objc func shown() {
    guard isFirstResponder else { return }
    keyboardOpen = true
    hand(words)
  }

  func hand(_ value: ReplyContext?) {
    guard handed != value else { return }
    handed = value
    conversationContext = value?.keyboard()
    inputDelegate?.conversationContext(conversationContext, didChange: self)
  }
}

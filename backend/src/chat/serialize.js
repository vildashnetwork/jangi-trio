function plainMap(value) {
  if (value instanceof Map) return Object.fromEntries(value);
  return value && typeof value === 'object' ? value : {};
}

export function serializeChatMessage(record) {
  const value = typeof record.toObject === 'function' ? record.toObject({ flattenMaps: true }) : record;
  const member = value.member && typeof value.member === 'object' ? value.member : {};
  const poll = value.poll ? {
    question: value.poll.question,
    options: value.poll.options || [],
    allowMultiple: Boolean(value.poll.allowMultiple),
    votes: plainMap(value.poll.votes),
    closedAt: value.poll.closedAt || null,
  } : null;
  const readReceipts = (value.readReceipts || []).flatMap((receipt) => {
    const memberId = receipt.memberId?._id || receipt.memberId;
    return memberId
      ? [{ memberId: String(memberId), readAt: receipt.readAt || null }]
      : [];
  });

  return {
    _id: String(value._id),
    type: value.type || 'text',
    text: value.text || '',
    media: value.media || [],
    poll,
    replyTo: value.replyTo ? {
      messageId: String(value.replyTo.messageId),
      memberName: value.replyTo.memberName,
      text: value.replyTo.text || '',
      hasMedia: Boolean(value.replyTo.hasMedia),
    } : null,
    reactions: plainMap(value.reactions),
    readBy: (value.readBy || []).map((id) => String(id?._id || id)),
    readReceipts,
    deletedAt: value.deletedAt || null,
    createdAt: value.createdAt,
    member: {
      id: String(member._id || member.id || value.member),
      name: member.name || 'Jangi member',
      picture: member.picture || null,
    },
  };
}

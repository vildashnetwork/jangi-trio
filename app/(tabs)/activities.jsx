import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Image, ImageBackground, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { io } from 'socket.io-client';
import * as ImagePicker from 'expo-image-picker';
import { API_URL, api, getSession, getStoredItem } from '../../src/api';
import ChatVideoCall from '../../src/ChatVideoCall';
import { GalleryViewer } from '../../src/GalleryViewer';
import { uploadChatMedia } from '../../src/cloudinary';
import { disableChatNotifications, enableChatNotifications, sendChatNotificationTest } from '../../src/chatNotifications';
import { useAppTheme } from '../../src/theme';

const MAX_MEDIA = 5;
const MAX_MEDIA_SIZE = 50 * 1024 * 1024;
const SOCKET_URL = API_URL.replace(/\/api\/?$/, '');
const CHAT_COLORS = {
  light: {
    header: '#008069',
    background: '#EFEAE2',
    accent: '#00A884',
    surface: '#FFFFFF',
    otherBubble: '#FFFFFF',
    ownBubble: '#D9FDD3',
    text: '#111B21',
    muted: '#667781',
    border: '#DADADA',
    danger: '#D73A49',
    success: '#008069',
    sender: '#008069',
    ownText: '#111B21',
    tick: '#8696A0',
    overlay: 'rgba(0,0,0,0.48)',
    datePill: '#F6F5F2',
    mediaPlaceholder: '#D5DBD7',
    reaction: '#FFFFFF',
    replyBackground: '#F5F6F6',
    replyOwn: '#075E54',
    replyOwnBackground: 'rgba(0,0,0,0.04)',
    pollTrack: '#E7EDEF',
  },
  dark: {
    header: '#1F2C34',
    background: '#0B141A',
    accent: '#00A884',
    surface: '#202C33',
    otherBubble: '#202C33',
    ownBubble: '#005C4B',
    text: '#E9EDEF',
    muted: '#8696A0',
    border: '#2A3942',
    danger: '#FF6B6B',
    success: '#00A884',
    sender: '#21C7A8',
    ownText: '#E9EDEF',
    tick: '#8696A0',
    overlay: 'rgba(0,0,0,0.62)',
    datePill: '#182229',
    mediaPlaceholder: '#27353D',
    reaction: '#202C33',
    replyBackground: '#182229',
    replyOwn: '#C8F6EA',
    replyOwnBackground: 'rgba(0,0,0,0.16)',
    pollTrack: '#34444D',
  },
};
const CHAT_THEME_PRESETS = [
  { id: 'classic', name: 'Jangi Green', swatch: '#008069' },
  { id: 'lagoon', name: 'Lagoon', swatch: '#128C7E' },
  { id: 'violet', name: 'Violet', swatch: '#7C5CE7' },
  { id: 'sunset', name: 'Sunset', swatch: '#E5743B' },
];
const CHAT_THEME_COLORS = {
  lagoon: {
    light: { header: '#075E54', background: '#E7F5F1', accent: '#128C7E', ownBubble: '#D5F2E2' },
    dark: { header: '#0B3B35', background: '#0A1B19', accent: '#00A884', surface: '#142723', otherBubble: '#142723', ownBubble: '#075E54' },
  },
  violet: {
    light: { header: '#65428D', background: '#F3EFFA', accent: '#7C5CE7', ownBubble: '#E9DDFB' },
    dark: { header: '#30213F', background: '#17121D', accent: '#A88AF3', surface: '#282033', otherBubble: '#282033', ownBubble: '#503A72' },
  },
  sunset: {
    light: { header: '#A44E2D', background: '#FBF0E8', accent: '#E5743B', ownBubble: '#FFE0C9' },
    dark: { header: '#4C2B22', background: '#1C1512', accent: '#F08B55', surface: '#30221C', otherBubble: '#30221C', ownBubble: '#67402E' },
  },
};

function getChatColors(mode, preset) {
  const palette = mode === 'dark' ? 'dark' : 'light';
  return {
    ...CHAT_COLORS[palette],
    ...(CHAT_THEME_COLORS[preset]?.[palette] || {}),
  };
}

function isVideo(asset) {
  return asset.type === 'video' || asset.mimeType?.startsWith('video/');
}

function extractFirstHttpUrl(text) {
  const candidate = String(text || '').match(/https?:\/\/[^\s<>"']+/i)?.[0]?.replace(/[),.!;:]+$/, '');
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatReadTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'time unavailable'
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatLastSeen(value, now = Date.now()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'last seen time unavailable';
  const elapsedSeconds = Math.max(0, Math.floor((now - date.getTime()) / 1000));
  if (elapsedSeconds < 60) return 'last seen just now';
  if (elapsedSeconds < 3600) return `last seen ${Math.floor(elapsedSeconds / 60)}m ago`;
  if (elapsedSeconds < 86400) return `last seen ${Math.floor(elapsedSeconds / 3600)}h ago`;
  return `last seen ${date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

function formatFCFAAmount(value) {
  return `${(Number(value) || 0).toLocaleString()} FCFA`;
}

function buildJangiSummaryText(summary) {
  const lines = [`Jangi history · ${summary.cycle?.name || 'Current selected cycle'}`, `Member: ${summary.member.name}`];
  if (!summary.cycle) {
    lines.push('No Jangi cycle is currently selected.');
  } else if (!summary.isParticipant) {
    lines.push('This member is not participating in the selected cycle.');
  } else {
    lines.push(`Cycle status: ${summary.cycle.status}`);
    lines.push(`Draw position: ${summary.draw?.position
      ? `#${summary.draw.position} · ${summary.draw.finalized ? 'finalized' : 'pending'}`
      : 'Not drawn yet'}`);
    if (Array.isArray(summary.contributions)) {
      lines.push('Contributions:');
      if (!summary.contributions.length) lines.push('No contribution records.');
      summary.contributions.forEach((item) => {
        const month = new Date(item.month).toLocaleDateString([], { month: 'short', year: 'numeric' });
        const paymentDate = item.paymentDate
          ? ` · paid ${new Date(item.paymentDate).toLocaleDateString()}`
          : '';
        lines.push(`${month}: ${formatFCFAAmount(item.amountPaid)} / ${formatFCFAAmount(item.expectedAmount)} · fee ${formatFCFAAmount(item.lateFeePaid)} / ${formatFCFAAmount(item.lateFeeAmount)} · ${item.status}${paymentDate}`);
      });
    }
    if (Array.isArray(summary.payouts)) {
      lines.push('Payouts:');
      if (!summary.payouts.length) lines.push('No payout records.');
      summary.payouts.forEach((item) => {
        const payoutDate = item.disbursedAt || item.scheduledDate || item.recipientConfirmedAt;
        const dateLabel = payoutDate ? ` · ${new Date(payoutDate).toLocaleDateString()}` : '';
        lines.push(`#${item.position} · ${formatFCFAAmount(item.amount)} · ${item.status}${dateLabel}`);
      });
    }
  }
  if (summary.savings) lines.push(`Current savings balance: ${formatFCFAAmount(summary.savings.balance)}`);
  return lines.join('\n');
}

function dateLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
}

function sameDay(first, second) {
  return Boolean(first && second && new Date(first).toDateString() === new Date(second).toDateString());
}

function getTypingSummary(members) {
  if (members.length === 1) return `${members[0].name || 'Someone'} is typing…`;
  const names = members.map((member) => member.name).filter(Boolean);
  if (members.length === 2 && names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (members.length > 2 && names.length >= 2) return `${names[0]}, ${names[1]} and ${members.length - 2} others are typing…`;
  return `${members.length} members are typing…`;
}

function normalizeMessage(message) {
  const member = message.member || {};
  return {
    ...message,
    member: {
      id: String(member.id || member._id || ''),
      name: member.name || 'Jangi member',
      picture: member.picture || null,
    },
  };
}

function MemberAvatar({ member, size = 34, colors, online }) {
  const initial = (member.name || 'J').trim().charAt(0).toUpperCase();
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: `${colors.accent}22`, borderColor: colors.border }]}>
      {member.picture
        ? <Image source={{ uri: member.picture }} style={{ width: size, height: size, borderRadius: size / 2 }} />
        : <Text style={[styles.avatarInitial, { color: colors.accent, fontSize: Math.max(12, size * 0.4) }]}>{initial}</Text>}
      {online !== undefined ? <View style={[styles.avatarStatus, { backgroundColor: online ? '#55C98B' : colors.muted, borderColor: colors.surface }]} /> : null}
    </View>
  );
}

function ChatMessage({
  message,
  members = [],
  totalMembers = 1,
  previous,
  own,
  groupStart,
  colors,
  currentUserId,
  bubbleMaxWidth,
  mediaTileWidth,
  highlighted,
  onOpenMedia,
  onOpenLink,
  onOpenReceipts,
  onActions,
  onJumpToMessage,
  onVote,
  onReact,
}) {
  const showDate = !previous || !sameDay(previous.createdAt, message.createdAt);
  const ownText = colors.ownText;
  const lastMessagePressRef = useRef(0);
  const linkUrl = message.deletedAt ? '' : extractFirstHttpUrl(message.text);
  const [linkPreview, setLinkPreview] = useState(null);
  const [linkPreviewStatus, setLinkPreviewStatus] = useState('idle');
  const myVotes = message.poll?.votes?.[currentUserId] || [];
  const [selectedPollOptions, setSelectedPollOptions] = useState(myVotes);
  useEffect(() => setSelectedPollOptions(myVotes), [message._id, myVotes.join('|')]);
  useEffect(() => {
    let active = true;
    setLinkPreview(null);
    if (!linkUrl) {
      setLinkPreviewStatus('idle');
      return () => { active = false; };
    }
    setLinkPreviewStatus('loading');
    api('/chat/link-preview', { method: 'POST', body: JSON.stringify({ url: linkUrl }) })
      .then(({ preview }) => {
        if (!active) return;
        setLinkPreview(preview || null);
        setLinkPreviewStatus(preview ? 'ready' : 'unavailable');
      })
      .catch(() => {
        if (active) setLinkPreviewStatus('unavailable');
      });
    return () => { active = false; };
  }, [linkUrl]);
  const membersById = new Map(members.map((member) => [String(member.id), member]));
  const reactions = Object.entries(message.reactions || {}).reduce((groups, [memberId, emoji]) => {
    groups[emoji] = [...(groups[emoji] || []), memberId];
    return groups;
  }, {});
  const totalVoters = Object.keys(message.poll?.votes || {}).length;
  const readIds = new Set((message.readBy || []).map(String));
  const seenCount = [...readIds].filter((id) => id !== message.member?.id).length;
  const recipientCount = Math.max(0, totalMembers - 1);
  const everyoneViewed = recipientCount > 0 && seenCount >= recipientCount;
  const hasReactions = Object.keys(reactions).length > 0;
  const handleMessagePress = (event) => {
    if (!own) return;
    const now = Date.now();
    if (now - lastMessagePressRef.current <= 350) {
      lastMessagePressRef.current = 0;
      event?.stopPropagation?.();
      onOpenReceipts(message);
      return;
    }
    lastMessagePressRef.current = now;
  };
  return (
    <View>
      {showDate ? (
        <View style={styles.dateDivider}>
          <Text style={[styles.dateText, { color: colors.muted, backgroundColor: colors.datePill }]}>{dateLabel(message.createdAt)}</Text>
        </View>
      ) : null}
      <View style={[
        styles.messageRow,
        own && styles.messageRowOwn,
        hasReactions && styles.messageRowWithReactions,
        !groupStart && styles.groupedMessageRow,
      ]}>
        {!own ? groupStart
          ? <MemberAvatar member={message.member || {}} size={30} colors={colors} />
          : <View style={styles.avatarSpacer} />
          : null}
        <View style={[
          styles.bubble,
          { maxWidth: bubbleMaxWidth, backgroundColor: own ? colors.ownBubble : colors.otherBubble },
          highlighted && { borderWidth: 2, borderColor: colors.accent },
          own ? groupStart ? styles.bubbleOwnTail : styles.bubbleOwnGrouped : groupStart ? styles.bubbleOtherTail : styles.bubbleOtherGrouped,
        ]}>
          {groupStart && !own ? (
            <View style={styles.messageMeta}>
              <Text style={[styles.sender, { color: colors.sender }]} numberOfLines={1}>{message.member?.name || 'Jangi member'}</Text>
            </View>
          ) : null}
          <Pressable onPress={handleMessagePress} onLongPress={() => {
            lastMessagePressRef.current = 0;
            onActions(message);
          }} delayLongPress={350}>
            {message.deletedAt ? (
              <Text style={[styles.deletedMessage, { color: own ? ownText : colors.muted }]}>This message was deleted</Text>
            ) : null}
            {!message.deletedAt && message.replyTo ? (
              <Pressable onPress={(event) => {
                event.stopPropagation?.();
                if (typeof onJumpToMessage === 'function') onJumpToMessage(message.replyTo.messageId);
              }} style={[styles.replyPreview, { borderLeftColor: own ? colors.replyOwn : colors.accent, backgroundColor: own ? colors.replyOwnBackground : colors.replyBackground }]}
                accessibilityRole="button" accessibilityLabel={`Jump to ${message.replyTo.memberName}'s original message`}>
                <Text style={[styles.replyName, { color: own ? colors.replyOwn : colors.accent }]} numberOfLines={1}>{message.replyTo.memberName}</Text>
                <Text style={[styles.replyText, { color: own ? ownText : colors.muted }]} numberOfLines={2}>
                  {message.replyTo.text || (message.replyTo.hasMedia ? 'Photo or video' : 'Message')}
                </Text>
              </Pressable>
            ) : null}
            {!message.deletedAt && message.text ? <Text style={[styles.messageText, { color: own ? ownText : colors.text }]}>{message.text}</Text> : null}
            {linkUrl ? (
              <Pressable onPress={(event) => {
                event.stopPropagation?.();
                onOpenLink(linkPreview?.url || linkUrl);
              }} style={[styles.linkPreviewCard, { width: mediaTileWidth, borderColor: colors.border, backgroundColor: own ? colors.ownBubble : colors.surface }]}
                accessibilityRole="button" accessibilityLabel={`Open link preview for ${linkPreview?.title || linkUrl}`}>
                {linkPreview?.image ? (
                  <Image source={{ uri: linkPreview.image }} style={[styles.linkPreviewImage, { height: mediaTileWidth * 0.56 }]} resizeMode="cover" />
                ) : null}
                <View style={styles.linkPreviewCopy}>
                  <Text style={[styles.linkPreviewSite, { color: colors.accent }]} numberOfLines={1}>
                    {linkPreview?.siteName || new URL(linkUrl).hostname}
                  </Text>
                  <Text style={[styles.linkPreviewTitle, { color: own ? ownText : colors.text }]} numberOfLines={2}>
                    {linkPreview?.title || (linkPreviewStatus === 'loading' ? 'Loading link preview…' : 'Preview unavailable')}
                  </Text>
                  {linkPreview?.description ? (
                    <Text style={[styles.linkPreviewDescription, { color: own ? ownText : colors.muted }]} numberOfLines={3}>
                      {linkPreview.description}
                    </Text>
                  ) : null}
                  <Text style={[styles.linkPreviewUrl, { color: colors.muted }]} numberOfLines={1}>{linkUrl}</Text>
                </View>
              </Pressable>
            ) : null}
            {!message.deletedAt && message.poll ? (
              <View style={[styles.pollCard, { borderColor: colors.border }]}>
                <Text style={[styles.pollQuestion, { color: own ? ownText : colors.text }]}>{message.poll.question}</Text>
                {message.poll.options.map((option) => {
                  const optionVoters = Object.entries(message.poll.votes || {})
                    .filter(([, optionIds]) => Array.isArray(optionIds) && optionIds.includes(option.id))
                    .map(([memberId]) => membersById.get(memberId) || { id: memberId, name: 'Jangi member', picture: null });
                  const votes = optionVoters.length;
                  const selected = selectedPollOptions.includes(option.id);
                  const percentage = totalVoters ? Math.round((votes / totalVoters) * 100) : 0;
                  return (
                    <Pressable key={option.id} disabled={Boolean(message.poll.closedAt)}
                      onPress={() => message.poll.allowMultiple
                        ? setSelectedPollOptions((current) => current.includes(option.id)
                          ? current.filter((id) => id !== option.id)
                          : [...current, option.id])
                        : onVote(message, [option.id])}
                      style={[styles.pollOption, { borderColor: colors.border }]}>
                      <View style={styles.pollOptionHeading}>
                        <Ionicons name={selected ? 'radio-button-on' : message.poll.allowMultiple ? 'square-outline' : 'radio-button-off'}
                          size={17} color={colors.accent} />
                        <Text style={[styles.pollOptionText, { color: own ? ownText : colors.text }]}>{option.text}</Text>
                        <Text style={[styles.pollCount, { color: own ? ownText : colors.muted }]}>{votes} · {percentage}%</Text>
                      </View>
                      <View style={[styles.pollTrack, { backgroundColor: colors.pollTrack }]}>
                        <View style={[styles.pollFill, { width: `${percentage}%`, backgroundColor: colors.accent }]} />
                      </View>
                      {optionVoters.length ? (
                        <View style={styles.pollVoters}>
                          {optionVoters.map((member) => (
                            <View key={member.id} style={[styles.pollVoter, { backgroundColor: `${colors.accent}18` }]}
                              accessible accessibilityLabel={`${member.name} voted for ${option.text}`}>
                              <MemberAvatar member={member} size={19} colors={colors} />
                              <Text style={[styles.pollVoterName, { color: own ? ownText : colors.text }]} numberOfLines={1}>
                                {member.name}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
                {message.poll.allowMultiple && !message.poll.closedAt ? (
                  <Pressable disabled={!selectedPollOptions.length} onPress={() => onVote(message, selectedPollOptions)}
                    style={[styles.voteButton, { backgroundColor: colors.accent }]}>
                    <Text style={[styles.voteButtonText, { color: '#FFFFFF' }]}>Vote</Text>
                  </Pressable>
                ) : null}
                <Text style={[styles.pollFootnote, { color: own ? ownText : colors.muted }]}>
                  {message.poll.closedAt ? 'Poll closed' : `${totalVoters} voter${totalVoters === 1 ? '' : 's'}${message.poll.allowMultiple ? ' · Select all that apply' : ''}`}
                </Text>
              </View>
            ) : null}
            {!message.deletedAt && message.media?.length ? (
              <View style={styles.mediaGrid}>
                {message.media.map((media, index) => {
                  const preview = media.thumbnailUrl || (media.mediaType === 'image' ? media.mediaUrl : '');
                  return (
                    <Pressable key={`${media.mediaUrl}-${index}`} onPress={() => onOpenMedia(message)}
                      accessibilityRole="button" accessibilityLabel={`View shared ${media.mediaType}`}>
                      <View style={[styles.sharedMedia, { width: mediaTileWidth, height: mediaTileWidth * 0.73, backgroundColor: colors.mediaPlaceholder, borderColor: colors.border }]}>
                        {preview
                          ? <Image source={{ uri: preview }} style={styles.sharedImage} resizeMode="cover" />
                          : <View style={styles.videoPlaceholder}><Ionicons name="videocam" size={28} color={colors.accent} /></View>}
                        {media.mediaType === 'video' ? (
                          <View style={styles.videoBadge}><Ionicons name="play" size={13} color="#FFFFFF" /></View>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </Pressable>
          <View style={styles.messageFooter}>
            <Pressable onPress={() => onActions(message)} accessibilityRole="button" accessibilityLabel="Message options">
              <Ionicons name="ellipsis-horizontal" size={14} color={colors.muted} />
            </Pressable>
            {own ? (
              <Pressable onPress={() => onOpenReceipts(message)} style={styles.readStatus}
                accessibilityRole="button" accessibilityLabel={`Seen by ${seenCount} of ${recipientCount} members. View read times.`}
                accessibilityHint="Double-tap the message to open these view details.">
                <Text style={[styles.readStatusCount, { color: colors.muted }]}>{seenCount}/{recipientCount}</Text>
                <Ionicons name={seenCount ? 'checkmark-done' : 'checkmark'} size={15}
                  color={everyoneViewed ? '#53BDEB' : colors.tick} />
              </Pressable>
            ) : null}
            <Text style={[styles.messageTime, { color: colors.muted }]}>{formatTime(message.createdAt)}</Text>
          </View>
        </View>
        {hasReactions ? (
          <View style={[styles.reactionsRow, own ? styles.reactionsOwn : styles.reactionsOther]}>
            {Object.entries(reactions).map(([emoji, memberIds]) => (
              <Pressable key={emoji} onPress={() => onReact(message, emoji)}
                style={[styles.reactionChip, { backgroundColor: colors.reaction, borderColor: colors.border }]}>
                <Text style={styles.reactionEmoji}>{emoji}</Text>
                <Text style={[styles.reactionCount, { color: colors.text }]}>{memberIds.length}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ReadReceiptsModal({ message, members, currentUserId, colors, onClose }) {
  if (!message) return null;
  const recipients = members.filter((member) => String(member.id) !== String(currentUserId));
  const readIds = new Set((message.readBy || []).map(String));
  const receiptsByMember = new Map((message.readReceipts || []).map((receipt) => [String(receipt.memberId), receipt]));
  const readCount = recipients.filter((member) => readIds.has(String(member.id))).length;
  const messagePreview = message.text || (message.media?.length ? 'Photo or video' : message.poll?.question || 'Message');

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.memberModal, { backgroundColor: colors.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close message views" />
        <View style={[styles.readReceiptSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.sheetHandle, { backgroundColor: colors.border }]} />
          <View style={styles.readReceiptHeader}>
            <View style={styles.memberSheetCopy}>
              <Text style={[styles.memberSheetTitle, { color: colors.text }]}>Message views</Text>
              <Text style={[styles.memberSheetSubtitle, { color: colors.muted }]}>
                {readCount} of {recipients.length} people viewed this message
              </Text>
            </View>
            <Pressable onPress={onClose} style={[styles.closeMemberList, { backgroundColor: colors.background }]}
              accessibilityRole="button" accessibilityLabel="Close message views">
              <Ionicons name="close" size={21} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={[styles.readReceiptPreview, { color: colors.text, backgroundColor: colors.background }]} numberOfLines={2}>
            {messagePreview}
          </Text>
          <FlatList
            data={recipients}
            keyExtractor={(member) => String(member.id)}
            ItemSeparatorComponent={() => <View style={[styles.memberSeparator, { backgroundColor: colors.border }]} />}
            renderItem={({ item }) => {
              const memberId = String(item.id);
              const viewed = readIds.has(memberId);
              const receipt = receiptsByMember.get(memberId);
              const status = viewed
                ? receipt?.readAt ? `Viewed ${formatReadTime(receipt.readAt)}` : 'Viewed · time unavailable'
                : 'Not viewed yet';
              return (
                <View style={styles.receiptMemberRow} accessible accessibilityLabel={`${item.name}, ${status}`}>
                  <MemberAvatar member={item} size={38} colors={colors} />
                  <View style={styles.receiptMemberCopy}>
                    <Text style={[styles.receiptMemberName, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
                    <Text style={[styles.receiptMemberStatus, { color: viewed ? colors.success : colors.muted }]}>{status}</Text>
                  </View>
                  <Ionicons name={viewed ? 'checkmark-done' : 'time-outline'} size={17} color={viewed ? colors.success : colors.muted} />
                </View>
              );
            }}
            ListEmptyComponent={<Text style={[styles.memberEmpty, { color: colors.muted }]}>There are no other members to show.</Text>}
            style={styles.memberList}
            contentContainerStyle={styles.memberListContent}
          />
        </View>
      </View>
    </Modal>
  );
}

export default function Activities() {
  const { mode } = useAppTheme();
  const [chatAppearance, setChatAppearance] = useState({ preset: 'classic', backgroundImage: null });
  const [canManageChatAppearance, setCanManageChatAppearance] = useState(false);
  const [showAppearancePanel, setShowAppearancePanel] = useState(false);
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceUploading, setAppearanceUploading] = useState(false);
  const [appearanceError, setAppearanceError] = useState('');
  const colors = getChatColors(mode, chatAppearance.preset);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const chatWidth = Math.min(windowWidth, 920);
  const bubbleMaxWidth = Math.min(560, Math.max(120, (chatWidth - 30) * 0.82));
  const mediaTileWidth = Math.max(0, Math.min(205, bubbleMaxWidth - 32));
  const sharedMediaTileSize = Math.max(72, Math.min(132, (Math.min(windowWidth, 720) - 56) / 3));
  const [messages, setMessages] = useState([]);
  const [memberDirectory, setMemberDirectory] = useState([]);
  const [onlineMembers, setOnlineMembers] = useState([]);
  const [lastSeenRefresh, setLastSeenRefresh] = useState(0);
  const [typingMembers, setTypingMembers] = useState([]);
  const [text, setText] = useState('');
  const [composerSelection, setComposerSelection] = useState({ start: 0, end: 0 });
  const [mentionSearch, setMentionSearch] = useState(null);
  const [summaryMember, setSummaryMember] = useState(null);
  const [memberSummary, setMemberSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [composerInputHeight, setComposerInputHeight] = useState(38);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [selectedMedia, setSelectedMedia] = useState([]);
  const [connection, setConnection] = useState('connecting');
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [error, setError] = useState('');
  const [initialError, setInitialError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [viewingMessage, setViewingMessage] = useState(null);
  const [readDetailsMessageId, setReadDetailsMessageId] = useState(null);
  const [showMemberList, setShowMemberList] = useState(false);
  const [showSharedMedia, setShowSharedMedia] = useState(false);
  const [sharedMedia, setSharedMedia] = useState([]);
  const [sharedMediaLoading, setSharedMediaLoading] = useState(false);
  const [sharedMediaError, setSharedMediaError] = useState('');
  const [sharedMediaHasMore, setSharedMediaHasMore] = useState(false);
  const [sharedMediaCursor, setSharedMediaCursor] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState(null);
  const [callState, setCallState] = useState(null);
  const [liveCall, setLiveCall] = useState(null);
  const [callJoining, setCallJoining] = useState(false);
  const [showPollComposer, setShowPollComposer] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [allowMultipleVotes, setAllowMultipleVotes] = useState(false);
  const [notificationEnabled, setNotificationEnabled] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const listRef = useRef(null);
  const loadingOlderRef = useRef(false);
  const pendingJumpIndexRef = useRef(null);
  const pendingJumpRetryRef = useRef(false);
  const highlightTimerRef = useRef(null);
  const sharedMediaLoadingRef = useRef(false);
  const socketRef = useRef(null);
  const fullWindowHeightRef = useRef(windowHeight);
  const currentUserIdRef = useRef('');
  const chatFocusedRef = useRef(false);
  const refreshingSocketAuthRef = useRef(false);
  const typingTimerRef = useRef(null);
  const typingSentRef = useRef(false);
  const composerTextRef = useRef('');
  const composerSelectionRef = useRef({ start: 0, end: 0 });
  const summaryRequestRef = useRef(0);
  const shouldStickToBottomRef = useRef(true);
  const preserveScrollRef = useRef(false);
  const scrollOffsetRef = useRef(0);
  const contentHeightRef = useRef(0);
  const androidKeyboardInset = Platform.OS === 'android' && keyboardHeight
    ? Math.max(0, keyboardHeight - Math.max(0, fullWindowHeightRef.current - windowHeight))
    : 0;

  useEffect(() => () => clearTimeout(highlightTimerRef.current), []);

  useEffect(() => {
    const timer = setInterval(() => setLastSeenRefresh(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      const height = event.endCoordinates?.height;
      setKeyboardHeight(typeof height === 'number' && Number.isFinite(height) ? height : 0);
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!keyboardHeight) fullWindowHeightRef.current = windowHeight;
  }, [keyboardHeight, windowHeight]);

  const emitChatActivity = useCallback(() => {
    socketRef.current?.emit('chat:activity', {
      active: chatFocusedRef.current && AppState.currentState === 'active',
    });
  }, []);

  useFocusEffect(useCallback(() => {
    chatFocusedRef.current = true;
    emitChatActivity();
    return () => {
      chatFocusedRef.current = false;
      emitChatActivity();
    };
  }, [emitChatActivity]));

  useEffect(() => {
    let active = true;
    getStoredItem('chatPushToken')
      .then((token) => { if (active) setNotificationEnabled(Boolean(token)); })
      .catch((storageError) => { if (active) setError(storageError.message || 'Unable to read notification settings.'); });
    return () => { active = false; };
  }, []);

  const stopTyping = useCallback(() => {
    clearTimeout(typingTimerRef.current);
    if (typingSentRef.current) socketRef.current?.emit('chat:typing', { typing: false });
    typingSentRef.current = false;
  }, []);

  const runChatAction = (event, payload) => new Promise((resolve, reject) => {
    const socket = socketRef.current;
    if (!socket?.connected) {
      reject(new Error('Reconnect to the chat before changing messages.'));
      return;
    }
    socket.timeout(10000).emit(event, payload, (timeoutError, response) => {
      if (timeoutError) reject(new Error('The chat server did not respond. Please try again.'));
      else if (!response?.ok) reject(new Error(response?.error || 'That chat action could not be completed.'));
      else resolve(response);
    });
  });

  const openGroupCall = async () => {
    if (Platform.OS === 'web') {
      setError('Group video calls are available in the Android and iOS app, not the web chat.');
      return;
    }
    if (Constants.appOwnership === 'expo') {
      setError('Video calls need the Jangi development build. Install it to call; chat still works in Expo Go.');
      return;
    }
    if (liveCall) return;
    setCallJoining(true);
    setError('');
    let joinedRoomName = null;
    try {
      const currentMemberId = currentUserIdRef.current;
      const alreadyJoined = callState?.participants?.some((participant) => participant.id === currentMemberId);
      const response = alreadyJoined
        ? { call: callState }
        : await runChatAction(
          callState ? 'chat:call:join' : 'chat:call:start',
          callState ? { roomName: callState.roomName } : {},
        );
      const call = response.call;
      if (!call?.roomName) throw new Error('The group call could not be started.');
      joinedRoomName = call.roomName;
      setCallState(call);
      const connection = await api('/chat/calls/token', {
        method: 'POST',
        body: JSON.stringify({ roomName: call.roomName }),
      });
      setLiveCall({ ...connection, call });
    } catch (callError) {
      if (joinedRoomName) socketRef.current?.emit('chat:call:leave', { roomName: joinedRoomName });
      setError(callError.message || 'Unable to join the group video call.');
    } finally {
      setCallJoining(false);
    }
  };

  const closeGroupCall = async (endForEveryone = false) => {
    const call = liveCall?.call;
    setLiveCall(null);
    if (!call) return;
    try {
      await runChatAction(endForEveryone ? 'chat:call:end' : 'chat:call:leave', { roomName: call.roomName });
    } catch (callError) {
      setError(callError.message || 'Unable to leave the group call.');
    }
  };

  const handlePollVote = async (message, optionIds) => {
    try {
      const { message: updated } = await runChatAction('chat:poll:vote', { messageId: message._id, optionIds });
      setMessages((current) => current.map((item) => item._id === updated._id ? normalizeMessage(updated) : item));
    } catch (voteError) {
      setError(voteError.message);
    }
  };

  const handleReaction = async (message, emoji) => {
    try {
      const { message: updated } = await runChatAction('chat:reaction', { messageId: message._id, emoji });
      setMessages((current) => current.map((item) => item._id === updated._id ? normalizeMessage(updated) : item));
    } catch (reactionError) {
      setError(reactionError.message);
    }
  };

  const handleNotificationSetting = async () => {
    setNotificationBusy(true);
    setError('');
    setNotice('');
    try {
      if (notificationEnabled) {
        await disableChatNotifications();
        setNotificationEnabled(false);
        setNotice('Chat alerts are turned off on this device.');
      } else {
        await enableChatNotifications();
        setNotificationEnabled(true);
        setNotice('Chat alerts are enabled on this device.');
      }
    } catch (notificationError) {
      setError(notificationError.message || 'Unable to update chat notifications.');
    } finally {
      setNotificationBusy(false);
    }
  };

  const saveChatAppearance = async (nextAppearance) => {
    setAppearanceSaving(true);
    setAppearanceError('');
    try {
      const savedAppearance = await api('/chat/appearance', {
        method: 'PUT',
        body: JSON.stringify(nextAppearance),
      });
      setChatAppearance({
        preset: savedAppearance.preset,
        backgroundImage: savedAppearance.backgroundImage || null,
      });
      return true;
    } catch (saveError) {
      setAppearanceError(saveError.message || 'Unable to save the group chat appearance.');
      return false;
    } finally {
      setAppearanceSaving(false);
    }
  };

  const chooseChatBackground = async () => {
    setAppearanceError('');
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error('Allow photo library access to set the chat background.');
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.85,
      });
      if (result.canceled) return;
      const asset = result.assets?.[0];
      if (!asset || asset.type !== 'image' && !asset.mimeType?.startsWith('image/')) {
        throw new Error('Choose an image for the group chat background.');
      }
      if (asset.fileSize > MAX_MEDIA_SIZE) throw new Error('The chat background image must be smaller than 50 MB.');
      setAppearanceUploading(true);
      const uploaded = await uploadChatMedia(asset);
      if (uploaded.mediaType !== 'image') throw new Error('Choose an image for the group chat background.');
      await saveChatAppearance({ ...chatAppearance, backgroundImage: uploaded.mediaUrl });
    } catch (uploadError) {
      setAppearanceError(uploadError.message || 'Unable to upload the chat background image.');
    } finally {
      setAppearanceUploading(false);
    }
  };

  const testChatNotifications = async () => {
    setNotificationBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await sendChatNotificationTest();
      setNotice(result.failures?.length
        ? `Expo accepted ${result.accepted} test alert(s); ${result.failures.length} were rejected.`
        : 'Expo accepted the test alert. Check this device’s notification settings.');
    } catch (testError) {
      setError(testError.message || 'Unable to send a test notification.');
    } finally {
      setNotificationBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    let socket;
    let appStateSubscription;

    async function connect() {
      setLoading(true);
      setError('');
      setInitialError('');
      try {
        const [history, directory, appearance] = await Promise.all([
          api('/chat/messages'),
          api('/chat/members'),
          api('/chat/appearance'),
        ]);
        const session = await getSession();
        if (!session.accessToken) throw new Error('Sign in again to join the group chat.');
        if (!active) return;

        currentUserIdRef.current = String(session.user?._id || session.user?.id || '');
        setCanManageChatAppearance(Boolean(session.user?.permissions?.includes('*')
          || session.user?.roles?.includes('president_admin')));
        setChatAppearance({
          preset: appearance?.preset || 'classic',
          backgroundImage: appearance?.backgroundImage || null,
        });
        setMessages((history.messages || []).map(normalizeMessage));
        setMemberDirectory(directory.members || []);
        setHasMore(Boolean(history.hasMore));
        setNextCursor(history.nextCursor || null);
        shouldStickToBottomRef.current = true;

        socket = io(`${SOCKET_URL}/chat`, {
          autoConnect: false,
          auth: { token: session.accessToken },
          reconnection: true,
          reconnectionDelayMax: 5000,
        });
        socketRef.current = socket;
        appStateSubscription = AppState.addEventListener('change', emitChatActivity);
        socket.on('connect', () => {
          if (active) setConnection('live');
          emitChatActivity();
          const unread = (history.messages || [])
            .filter((message) => message.member?.id !== currentUserIdRef.current
              && !message.readBy?.includes(currentUserIdRef.current))
            .slice(-50)
            .map((message) => message._id);
          if (unread.length) socket.emit('chat:read', { messageIds: unread });
        });
        socket.on('disconnect', () => {
          if (!active) return;
          setConnection('reconnecting');
          setTypingMembers([]);
        });
        socket.on('connect_error', (connectError) => {
          if (!active) return;
          setConnection('offline');
          if (connectError.message === 'Membership not approved') {
            setError('Your membership is not approved for the group chat.');
            return;
          }
          if (connectError.message !== 'Authentication required' || refreshingSocketAuthRef.current) return;
          refreshingSocketAuthRef.current = true;
          api('/auth/me')
            .then(getSession)
            .then((freshSession) => {
              if (!active || !freshSession.accessToken) return;
              socket.auth = { token: freshSession.accessToken };
              socket.connect();
            })
            .catch((authError) => {
              if (active) setError(authError.message || 'Sign in again to reconnect to chat.');
            })
            .finally(() => { refreshingSocketAuthRef.current = false; });
        });
        socket.io.on('reconnect_attempt', () => { if (active) setConnection('reconnecting'); });
        socket.on('chat:presence', (members) => { if (active) setOnlineMembers(members); });
        socket.on('chat:last-seen:update', ({ memberId, lastSeenAt }) => {
          if (!active) return;
          setMemberDirectory((current) => current.map((member) => (
            member.id === String(memberId) ? { ...member, lastSeenAt } : member
          )));
        });
        socket.on('chat:appearance:update', (updatedAppearance) => {
          if (!active) return;
          setChatAppearance({
            preset: updatedAppearance?.preset || 'classic',
            backgroundImage: updatedAppearance?.backgroundImage || null,
          });
        });
        socket.on('chat:call:state', (call) => {
          if (!active) return;
          setCallState(call);
          setLiveCall((current) => current && current.call.roomName === call?.roomName ? current : null);
        });
        socket.on('chat:message:new', (message) => {
          if (!active) return;
          const normalized = normalizeMessage(message);
          setMessages((current) => current.some((item) => item._id === message._id)
            ? current
            : [...current, normalized].slice(-250));
          if (normalized.member.id !== currentUserIdRef.current && chatFocusedRef.current
            && AppState.currentState === 'active') {
            socket.emit('chat:read', { messageIds: [normalized._id] });
          }
        });
        socket.on('chat:message:update', (message) => {
          if (!active) return;
          const normalized = normalizeMessage(message);
          setMessages((current) => current.map((item) => item._id === normalized._id ? normalized : item));
        });
        socket.on('chat:message:hidden', ({ messageId }) => {
          if (!active) return;
          setMessages((current) => current.filter((item) => item._id !== messageId));
        });
        socket.on('chat:read:update', ({ memberId, messageIds, readAt }) => {
          if (!active || memberId === currentUserIdRef.current) return;
          const readIds = new Set(messageIds);
          setMessages((current) => current.map((item) => {
            if (!readIds.has(item._id)) return item;
            const alreadyRead = item.readBy?.includes(memberId);
            const receipts = item.readReceipts || [];
            const hasReceipt = receipts.some((receipt) => String(receipt.memberId) === memberId);
            return {
              ...item,
              readBy: alreadyRead ? item.readBy : [...(item.readBy || []), memberId],
              readReceipts: alreadyRead || hasReceipt || !readAt
                ? receipts
                : [...receipts, { memberId, readAt }],
            };
          }));
        });
        socket.on('chat:typing:update', (update) => {
          if (!active || update.userId === String(session.user?._id || session.user?.id)) return;
          setTypingMembers((current) => update.typing
            ? current.some((member) => member.userId === update.userId) ? current : [...current, update]
            : current.filter((member) => member.userId !== update.userId));
        });
        socket.connect();
      } catch (loadError) {
        if (active) setInitialError(loadError.message || 'Unable to load the group chat.');
      } finally {
        if (active) setLoading(false);
      }
    }

    connect();
    return () => {
      active = false;
      clearTimeout(typingTimerRef.current);
      appStateSubscription?.remove();
      socket?.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [attempt, emitChatActivity]);

  const chooseMedia = async () => {
    setError('');
    try {
      const remaining = MAX_MEDIA - selectedMedia.length;
      if (remaining <= 0) throw new Error(`Share up to ${MAX_MEDIA} items in one message.`);
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error('Allow photo library access to share media.');
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        allowsMultipleSelection: remaining > 1,
        allowsEditing: false,
        selectionLimit: remaining,
        quality: 0.9,
      });
      if (result.canceled) return;
      const assets = result.assets || [];
      if (!assets.length) throw new Error('No media was selected.');
      if (assets.some((asset) => asset.fileSize > MAX_MEDIA_SIZE)) throw new Error('Each photo or video must be smaller than 50 MB.');
      if (assets.some((asset) => !isVideo(asset) && !asset.mimeType?.startsWith('image/') && asset.type !== 'image')) {
        throw new Error('Choose photos or videos to share.');
      }
      setSelectedMedia((current) => [...current, ...assets].slice(0, MAX_MEDIA));
    } catch (pickError) {
      setError(pickError.message || 'Unable to select media.');
    }
  };

  const updateMentionSearch = (value, cursor) => {
    const prefix = value.slice(0, cursor);
    const match = /(^|\s|[\(\[\{])@([^\s@]*)$/.exec(prefix);
    if (!match) {
      setMentionSearch(null);
      return;
    }
    setMentionSearch({
      start: cursor - match[0].length + match[1].length,
      end: cursor,
      query: match[2],
    });
  };

  const handleComposerSelectionChange = (event) => {
    const selection = event.nativeEvent.selection;
    composerSelectionRef.current = selection;
    setComposerSelection(selection);
    updateMentionSearch(text, selection.start);
  };

  const handleTextChange = (value) => {
    const previousText = composerTextRef.current;
    const previousSelection = composerSelectionRef.current;
    const cursor = previousSelection.start === previousText.length
      ? value.length
      : Math.min(previousSelection.start, value.length);
    composerTextRef.current = value;
    composerSelectionRef.current = { start: cursor, end: cursor };
    setComposerSelection({ start: cursor, end: cursor });
    setText(value);
    updateMentionSearch(value, cursor);
    if (!value.trim()) setComposerInputHeight(38);
    const socket = socketRef.current;
    if (!value.trim() || !socket?.connected) {
      stopTyping();
      return;
    }
    if (!typingSentRef.current) {
      socket.emit('chat:typing', { typing: true });
      typingSentRef.current = true;
    }
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(stopTyping, 1600);
  };

  const selectMention = async (member) => {
    if (!mentionSearch) return;
    const mentionText = `@${member.name} `;
    const nextText = `${text.slice(0, mentionSearch.start)}${mentionText}${text.slice(mentionSearch.end)}`;
    const cursor = mentionSearch.start + mentionText.length;
    composerTextRef.current = nextText;
    composerSelectionRef.current = { start: cursor, end: cursor };
    setComposerSelection({ start: cursor, end: cursor });
    setText(nextText);
    setMentionSearch(null);
    setSummaryMember(member);
    setMemberSummary(null);
    setSummaryLoading(true);
    setSummaryError('');
    const requestId = summaryRequestRef.current + 1;
    summaryRequestRef.current = requestId;
    try {
      const summary = await api(`/chat/members/${encodeURIComponent(member.id)}/jangi-summary`);
      if (summaryRequestRef.current === requestId) setMemberSummary(summary);
    } catch (summaryLoadError) {
      if (summaryRequestRef.current === requestId) {
        setSummaryError(summaryLoadError.message || 'Unable to load this member’s Jangi summary.');
      }
    } finally {
      if (summaryRequestRef.current === requestId) setSummaryLoading(false);
    }
  };

  const addSummaryToDraft = () => {
    if (!memberSummary) return;
    const summaryText = buildJangiSummaryText(memberSummary);
    const nextText = text.trim() ? `${text.trim()}\n\n${summaryText}` : summaryText;
    if (nextText.length > 2000) {
      setError('This Jangi summary is too long to add to one chat message.');
      return;
    }
    const cursor = nextText.length;
    composerTextRef.current = nextText;
    composerSelectionRef.current = { start: cursor, end: cursor };
    setComposerSelection({ start: cursor, end: cursor });
    setText(nextText);
    setSummaryMember(null);
    setMemberSummary(null);
    setSummaryError('');
  };

  const handleComposerContentSizeChange = (event) => {
    const height = event.nativeEvent.contentSize?.height;
    if (typeof height !== 'number' || !Number.isFinite(height)) return;
    const nextHeight = Math.max(38, Math.min(110, Math.ceil(height)));
    setComposerInputHeight((current) => current === nextHeight ? current : nextHeight);
  };

  const sendMessage = async () => {
    const socket = socketRef.current;
    const messageText = text.trim();
    const assets = [...selectedMedia];
    if (!messageText && !assets.length) return;
    if (!socket?.connected) {
      setError('You are offline. Reconnect before sending your message.');
      return;
    }

    setSending(true);
    setError('');
    setUploadProgress(0);
    try {
      const media = [];
      for (let index = 0; index < assets.length; index += 1) {
        media.push(await uploadChatMedia(assets[index], (percent) => {
          setUploadProgress(Math.round(((index + percent / 100) / assets.length) * 100));
        }));
      }
      shouldStickToBottomRef.current = true;
      await new Promise((resolve, reject) => {
        socket.timeout(15000).emit('chat:message', {
          text: messageText,
          media,
          ...(replyingTo ? { replyToId: replyingTo._id } : {}),
        }, (timeoutError, response) => {
          if (timeoutError) {
            reject(new Error('The chat server did not confirm your message. Check the conversation before retrying.'));
          } else if (!response?.ok) {
            reject(new Error(response?.error || 'Your message could not be sent.'));
          } else {
            resolve(response.message);
          }
        });
      });
      setText('');
      composerTextRef.current = '';
      composerSelectionRef.current = { start: 0, end: 0 };
      setComposerSelection({ start: 0, end: 0 });
      setMentionSearch(null);
      setSummaryMember(null);
      setMemberSummary(null);
      setSummaryError('');
      setComposerInputHeight(38);
      setSelectedMedia([]);
      setReplyingTo(null);
      stopTyping();
    } catch (sendError) {
      setError(sendError.message || 'Your message could not be sent.');
    } finally {
      setSending(false);
      setUploadProgress(0);
    }
  };

  const createPoll = async () => {
    const socket = socketRef.current;
    const question = pollQuestion.trim();
    const options = pollOptions.map((option) => option.trim()).filter(Boolean);
    if (!question || options.length < 2) {
      setError('Enter a poll question and at least two options.');
      return;
    }
    if (!socket?.connected) {
      setError('You are offline. Reconnect before creating a poll.');
      return;
    }
    setSending(true);
    setError('');
    try {
      await new Promise((resolve, reject) => {
        socket.timeout(15000).emit('chat:message', {
          type: 'poll',
          poll: { question, options, allowMultiple: allowMultipleVotes },
        }, (timeoutError, response) => {
          if (timeoutError) reject(new Error('The chat server did not confirm the poll. Check the conversation before retrying.'));
          else if (!response?.ok) reject(new Error(response?.error || 'The poll could not be created.'));
          else resolve(response.message);
        });
      });
      setShowPollComposer(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setAllowMultipleVotes(false);
    } catch (pollError) {
      setError(pollError.message || 'The poll could not be created.');
    } finally {
      setSending(false);
    }
  };

  const deleteMessage = async (message, forEveryone) => {
    setActionMessage(null);
    try {
      if (forEveryone) {
        const { message: updated } = await runChatAction('chat:delete-for-everyone', { messageId: message._id });
        setMessages((current) => current.map((item) => item._id === updated._id ? normalizeMessage(updated) : item));
      } else {
        await runChatAction('chat:delete-for-me', { messageId: message._id });
        setMessages((current) => current.filter((item) => item._id !== message._id));
      }
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const closePoll = async (message) => {
    setActionMessage(null);
    try {
      const { message: updated } = await runChatAction('chat:poll:close', { messageId: message._id });
      setMessages((current) => current.map((item) => item._id === updated._id ? normalizeMessage(updated) : item));
    } catch (closeError) {
      setError(closeError.message);
    }
  };

  const loadSharedMedia = async (before = null, reset = false) => {
    if (sharedMediaLoadingRef.current) return;
    sharedMediaLoadingRef.current = true;
    setSharedMediaLoading(true);
    if (reset) setSharedMediaError('');
    try {
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const page = await api(`/chat/media${query}`);
      setSharedMedia((current) => reset
        ? page.media || []
        : [...current, ...(page.media || []).filter((item) => !current.some((existing) => existing.id === item.id))]);
      setSharedMediaHasMore(Boolean(page.hasMore));
      setSharedMediaCursor(page.nextCursor || null);
    } catch (mediaError) {
      setSharedMediaError(mediaError.message || 'Unable to load shared chat media.');
    } finally {
      sharedMediaLoadingRef.current = false;
      setSharedMediaLoading(false);
    }
  };

  const openSharedMedia = () => {
    setShowSharedMedia(true);
    setSharedMedia([]);
    setSharedMediaCursor(null);
    setSharedMediaHasMore(false);
    setSharedMediaError('');
    void loadSharedMedia(null, true);
  };

  const loadEarlier = async () => {
    if (!nextCursor || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setError('');
    preserveScrollRef.current = true;
    try {
      const page = await api(`/chat/messages?before=${encodeURIComponent(nextCursor)}`);
      if (!page.messages?.length) preserveScrollRef.current = false;
      setMessages((current) => {
        const ids = new Set(current.map((message) => message._id));
        return [...page.messages.map(normalizeMessage).filter((message) => !ids.has(message._id)), ...current];
      });
      setHasMore(Boolean(page.hasMore));
      setNextCursor(page.nextCursor || null);
    } catch (loadError) {
      preserveScrollRef.current = false;
      setError(loadError.message || 'Unable to load earlier messages.');
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  const jumpToMessage = async (messageId) => {
    if (!messageId) return;
    let combinedMessages = messages;
    let targetIndex = combinedMessages.findIndex((message) => message._id === messageId);
    if (targetIndex < 0 && loadingOlderRef.current) {
      setError('Wait for earlier messages to finish loading, then try again.');
      return;
    }

    if (targetIndex < 0) {
      let cursor = nextCursor;
      let canLoadMore = hasMore;
      if (cursor && canLoadMore) {
        loadingOlderRef.current = true;
        setLoadingOlder(true);
      }
      try {
        while (cursor && canLoadMore && targetIndex < 0) {
          const page = await api(`/chat/messages?before=${encodeURIComponent(cursor)}`);
          const existingIds = new Set(combinedMessages.map((message) => message._id));
          const earlierMessages = (page.messages || []).map(normalizeMessage).filter((message) => !existingIds.has(message._id));
          combinedMessages = [...earlierMessages, ...combinedMessages];
          setMessages(combinedMessages);
          cursor = page.nextCursor || null;
          canLoadMore = Boolean(page.hasMore);
          setNextCursor(cursor);
          setHasMore(canLoadMore);
          targetIndex = combinedMessages.findIndex((message) => message._id === messageId);
          if (!earlierMessages.length) break;
        }
      } catch (loadError) {
        setError(loadError.message || 'Unable to find the replied-to message.');
        return;
      } finally {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }

    if (targetIndex < 0) {
      setError('That replied-to message is no longer available in this chat.');
      return;
    }
    setError('');
    setHighlightedMessageId(messageId);
    pendingJumpIndexRef.current = targetIndex;
    pendingJumpRetryRef.current = false;
    setTimeout(() => {
      listRef.current?.scrollToIndex({ index: targetIndex, animated: true, viewPosition: 0.5 });
    }, 60);
    clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId(null);
      pendingJumpIndexRef.current = null;
    }, 2200);
  };

  const openChatLink = async (url) => {
    try {
      if (!await Linking.canOpenURL(url)) throw new Error('This link cannot be opened on this device.');
      await Linking.openURL(url);
    } catch (linkError) {
      setError(linkError.message || 'Unable to open this link.');
    }
  };

  const renderMessage = ({ item, index }) => {
    const own = Boolean(item.member?.id && item.member.id === currentUserIdRef.current);
    return (
      <ChatMessage
        message={item}
        members={memberDirectory}
        totalMembers={memberDirectory.length}
        previous={messages[index - 1]}
        own={own}
        groupStart={!messages[index - 1]
          || messages[index - 1].member?.id !== item.member?.id
          || !sameDay(messages[index - 1].createdAt, item.createdAt)}
        currentUserId={currentUserIdRef.current}
        colors={colors}
        bubbleMaxWidth={bubbleMaxWidth}
        mediaTileWidth={mediaTileWidth}
        highlighted={item._id === highlightedMessageId}
        onOpenMedia={setViewingMessage}
        onOpenLink={openChatLink}
        onOpenReceipts={(message) => setReadDetailsMessageId(message._id)}
        onActions={setActionMessage}
        onJumpToMessage={jumpToMessage}
        onVote={handlePollVote}
        onReact={handleReaction}
      />
    );
  };

  const onContentSizeChange = (_width, height) => {
    const previousHeight = contentHeightRef.current;
    contentHeightRef.current = height;
    if (preserveScrollRef.current) {
      preserveScrollRef.current = false;
      listRef.current?.scrollToOffset({
        offset: Math.max(0, scrollOffsetRef.current + height - previousHeight),
        animated: false,
      });
    } else if (shouldStickToBottomRef.current) {
      shouldStickToBottomRef.current = false;
      listRef.current?.scrollToEnd({ animated: false });
    }
  };

  const connectionLabel = connection === 'live' ? 'Live' : connection === 'connecting' ? 'Connecting' : connection === 'offline' ? 'Offline' : 'Reconnecting';
  const ownText = colors.ownText;
  const typingStatus = getTypingSummary(typingMembers);
  const readDetailsMessage = messages.find((message) => message._id === readDetailsMessageId) || null;
  const connectionSubtitle = connection !== 'live'
    ? connectionLabel
    : callState
      ? `Video call · ${callState.participants.length}/3`
      : typingMembers.length === 1
      ? typingStatus
      : typingMembers.length > 1
        ? typingStatus
        : `${onlineMembers.length} online`;
  const onlineIds = new Set(onlineMembers.map((member) => member.id));
  const allMembers = memberDirectory.length ? memberDirectory : onlineMembers;
  const mentionSuggestions = mentionSearch
    ? allMembers
      .filter((member) => member.name.toLocaleLowerCase().includes(mentionSearch.query.toLocaleLowerCase()))
      .slice(0, 6)
    : [];

  return (
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'web' ? 'height' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 84 : 0}>
      <View style={[styles.chatFrame, { backgroundColor: colors.background, paddingBottom: androidKeyboardInset }]}>
        <View style={[styles.header, { backgroundColor: colors.header }]}>
          <Pressable onPress={() => setShowMemberList(true)} style={styles.headerTap}
            accessibilityRole="button" accessibilityLabel={`View members. ${onlineMembers.length} online out of ${allMembers.length}.`}>
            <View style={styles.groupAvatar}>
              <Ionicons name="people" size={24} color="#FFFFFF" />
            </View>
            <View style={styles.headerCopy}>
              <Text style={styles.headerTitle} numberOfLines={1}>Jangi members</Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>{connectionSubtitle}</Text>
            </View>
          </Pressable>
          <View style={styles.headerActions}>
            <Pressable onPress={openGroupCall} disabled={callJoining || connection !== 'live' || Boolean(liveCall)}
              style={[styles.headerActionButton, callState && styles.activeCallButton]}
              accessibilityRole="button"
              accessibilityLabel={callJoining ? 'Joining group video call' : callState ? `Join group video call with ${callState.participants.length} of 3 participants` : 'Start a group video call'}>
              {callJoining
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Ionicons name="videocam" size={20} color="#FFFFFF" />}
            </Pressable>
            <Pressable onPress={openSharedMedia} style={styles.headerActionButton}
              accessibilityRole="button" accessibilityLabel="View shared photos and videos">
              <Ionicons name="images-outline" size={20} color="#FFFFFF" />
            </Pressable>
            <Pressable onPress={handleNotificationSetting} disabled={notificationBusy}
              style={styles.headerActionButton} accessibilityRole="button"
              accessibilityLabel={notificationEnabled ? 'Turn off chat notifications' : 'Enable chat notifications'}>
              {notificationBusy
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Ionicons name={notificationEnabled ? 'notifications' : 'notifications-off-outline'} size={19} color="#FFFFFF" />}
            </Pressable>
            {notificationEnabled ? (
              <Pressable onPress={testChatNotifications} disabled={notificationBusy}
                style={styles.headerActionButton} accessibilityRole="button" accessibilityLabel="Send a test notification">
                <Ionicons name="paper-plane-outline" size={18} color="#FFFFFF" />
              </Pressable>
            ) : null}
          </View>
        </View>
        {loading ? (
          <View style={styles.loadingState}><ActivityIndicator color={colors.accent} /><Text style={[styles.stateText, { color: colors.muted }]}>Opening the lounge…</Text></View>
        ) : initialError && !messages.length ? (
          <View style={styles.loadingState}>
            <Ionicons name="cloud-offline-outline" size={34} color={colors.muted} />
            <Text style={[styles.stateText, { color: colors.text }]}>{initialError}</Text>
            <Pressable onPress={() => setAttempt((value) => value + 1)} style={[styles.retryButton, { backgroundColor: colors.accent }]}>
              <Text style={[styles.retryText, { color: ownText }]}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.messageStage}>
              {chatAppearance.backgroundImage ? (
                <>
                  <ImageBackground source={{ uri: chatAppearance.backgroundImage }} resizeMode="cover" style={StyleSheet.absoluteFill} />
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
                    backgroundColor: mode === 'dark' ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.28)',
                  }]} />
                </>
              ) : null}
              <FlatList
                ref={listRef}
                style={styles.messages}
                data={messages}
                keyExtractor={(item) => item._id}
                renderItem={renderMessage}
                contentContainerStyle={[styles.messageList, !messages.length && styles.emptyList]}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={onContentSizeChange}
                onScrollToIndexFailed={({ index, averageItemLength }) => {
                  if (pendingJumpIndexRef.current !== index || pendingJumpRetryRef.current) return;
                  pendingJumpRetryRef.current = true;
                  listRef.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });
                  setTimeout(() => {
                    if (pendingJumpIndexRef.current === index) {
                      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
                    }
                  }, 100);
                }}
                onScroll={(event) => {
                  const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
                  scrollOffsetRef.current = contentOffset.y;
                  const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
                  shouldStickToBottomRef.current = distanceFromBottom < 100;
                }}
                scrollEventThrottle={100}
                ListHeaderComponent={hasMore ? (
                  <Pressable onPress={loadEarlier} disabled={loadingOlder} style={[styles.loadEarlier, { borderColor: colors.border }]}>
                    {loadingOlder ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="chevron-up" size={16} color={colors.accent} />}
                    <Text style={[styles.loadEarlierText, { color: colors.accent }]}>{loadingOlder ? 'Loading earlier messages' : 'Load earlier messages'}</Text>
                  </Pressable>
                ) : null}
                ListEmptyComponent={(
                  <View style={styles.emptyState}>
                    <View style={[styles.emptyIcon, { backgroundColor: `${colors.accent}16` }]}><Ionicons name="chatbubble-ellipses" size={27} color={colors.accent} /></View>
                    <Text style={[styles.emptyTitle, { color: colors.text }]}>Start the conversation</Text>
                    <Text style={[styles.emptyCopy, { color: colors.muted }]}>Share a moment, ask a question, or send a little encouragement.</Text>
                  </View>
                )}
                ListFooterComponent={<View style={{ height: 6 }} />}
              />
              {typingMembers.length ? (
                <View style={[styles.typingIndicator, { backgroundColor: `${colors.accent}18` }]}
                  accessible accessibilityRole="text" accessibilityLabel={typingStatus}>
                  <Ionicons name="ellipsis-horizontal" size={17} color={colors.accent} />
                  <Text style={[styles.typingIndicatorText, { color: colors.accent }]} numberOfLines={1}>{typingStatus}</Text>
                </View>
              ) : null}
            </View>
            <View style={[styles.composerWrap, { borderColor: colors.border, backgroundColor: colors.background }]}>
              {notice ? <Text style={[styles.noticeText, { color: colors.success }]}>{notice}</Text> : null}
              {mentionSearch ? (
                <View style={[styles.mentionSuggestions, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  {mentionSuggestions.map((member) => {
                    const online = onlineIds.has(member.id);
                    const status = online ? 'Online' : member.lastSeenAt ? formatLastSeen(member.lastSeenAt, lastSeenRefresh || Date.now()) : 'Offline';
                    return (
                      <Pressable key={member.id} onPress={() => selectMention(member)}
                        style={styles.mentionRow} accessibilityRole="button"
                        accessibilityLabel={`Mention ${member.name}. ${status}.`}>
                        <MemberAvatar member={member} size={34} colors={colors} online={online} />
                        <View style={styles.mentionCopy}>
                          <Text style={[styles.mentionName, { color: colors.text }]} numberOfLines={1}>{member.name}</Text>
                          <Text style={[styles.mentionStatus, { color: online ? colors.success : colors.muted }]} numberOfLines={1}>{status}</Text>
                        </View>
                        <Ionicons name="at" size={17} color={colors.accent} />
                      </Pressable>
                    );
                  })}
                  {!mentionSuggestions.length ? (
                    <Text style={[styles.mentionEmpty, { color: colors.muted }]}>No group members match that search.</Text>
                  ) : null}
                </View>
              ) : null}
              {summaryMember ? (
                <View style={[styles.summaryPreview, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.summaryHeader}>
                    <View style={[styles.summaryIcon, { backgroundColor: `${colors.accent}18` }]}>
                      <Ionicons name="stats-chart" size={17} color={colors.accent} />
                    </View>
                    <View style={styles.summaryHeaderCopy}>
                      <Text style={[styles.summaryTitle, { color: colors.text }]} numberOfLines={1}>Jangi history · {summaryMember.name}</Text>
                      <Text style={[styles.summarySubtitle, { color: colors.muted }]}>Private preview · nothing shared yet</Text>
                    </View>
                    <Pressable onPress={() => {
                      summaryRequestRef.current += 1;
                      setSummaryMember(null);
                      setMemberSummary(null);
                      setSummaryError('');
                      setSummaryLoading(false);
                    }} accessibilityRole="button" accessibilityLabel="Dismiss Jangi summary preview">
                      <Ionicons name="close" size={19} color={colors.muted} />
                    </Pressable>
                  </View>
                  {summaryLoading ? (
                    <View style={styles.summaryLoading}>
                      <ActivityIndicator size="small" color={colors.accent} />
                      <Text style={[styles.summaryBody, { color: colors.muted }]}>Loading current-cycle details…</Text>
                    </View>
                  ) : summaryError ? (
                    <Text style={[styles.summaryBody, { color: colors.danger }]}>{summaryError}</Text>
                  ) : memberSummary ? (
                    <>
                      <Text style={[styles.summaryBody, { color: colors.text }]}>{buildJangiSummaryText(memberSummary)}</Text>
                      {!memberSummary.visibility.savings ? (
                        <Text style={[styles.summaryAccessNote, { color: colors.muted }]}>Savings balance is hidden for accounts without savings-management access.</Text>
                      ) : null}
                    </>
                  ) : null}
                  {memberSummary ? (
                    <Pressable onPress={addSummaryToDraft} style={[styles.summaryAction, { backgroundColor: colors.accent }]}
                      accessibilityRole="button" accessibilityLabel="Add Jangi history summary to message draft">
                      <Ionicons name="add" size={17} color="#FFFFFF" />
                      <Text style={styles.summaryActionText}>Add summary to draft</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {selectedMedia.length ? (
                <View style={styles.selectedStrip}>
                  {selectedMedia.map((asset, index) => (
                    <View key={`${asset.uri}-${index}`} style={[styles.selectedTile, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      {isVideo(asset)
                        ? <View style={styles.videoPlaceholder}><Ionicons name="videocam" size={22} color={colors.accent} /></View>
                        : <Image source={{ uri: asset.uri }} style={styles.selectedImage} resizeMode="cover" />}
                      {!sending ? (
                        <Pressable onPress={() => setSelectedMedia((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                          style={styles.removeMedia} accessibilityRole="button" accessibilityLabel="Remove selected media">
                          <Ionicons name="close" size={13} color="#FFFFFF" />
                        </Pressable>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}
              {sending ? (
                <View style={styles.uploadProgress}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={[styles.progressText, { color: colors.muted }]}>{selectedMedia.length ? `Sharing media ${uploadProgress}%` : 'Sending message…'}</Text>
                </View>
              ) : null}
              {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
              {replyingTo ? (
                <View style={[styles.replyComposer, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={[styles.replyComposerAccent, { backgroundColor: colors.accent }]} />
                  <View style={styles.replyComposerCopy}>
                    <Text style={[styles.replyName, { color: colors.accent }]} numberOfLines={1}>Replying to {replyingTo.member?.name}</Text>
                    <Text style={[styles.replyText, { color: colors.muted }]} numberOfLines={1}>
                      {replyingTo.text || (replyingTo.media?.length ? 'Photo or video' : replyingTo.poll?.question || 'Message')}
                    </Text>
                  </View>
                  <Pressable onPress={() => setReplyingTo(null)} accessibilityRole="button" accessibilityLabel="Cancel reply">
                    <Ionicons name="close" size={19} color={colors.muted} />
                  </Pressable>
                </View>
              ) : null}
              <View style={styles.composerRow}>
                <View style={[styles.inputGroup, { backgroundColor: colors.surface }]}>
                  <Pressable onPress={chooseMedia} disabled={sending || selectedMedia.length >= MAX_MEDIA}
                    style={styles.inputIconButton} accessibilityRole="button" accessibilityLabel="Attach photos or videos">
                    <Ionicons name="add" size={24} color={colors.muted} />
                  </Pressable>
                  <TextInput
                    value={text}
                    onChangeText={handleTextChange}
                    onSelectionChange={handleComposerSelectionChange}
                    selection={composerSelection}
                    onContentSizeChange={handleComposerContentSizeChange}
                    onBlur={stopTyping}
                    editable={!sending}
                    placeholder="Message everyone…"
                    placeholderTextColor={colors.muted}
                    multiline
                    scrollEnabled={composerInputHeight >= 110}
                    maxLength={2000}
                    accessibilityLabel="Group chat message"
                    style={[styles.composerInput, { color: colors.text, height: composerInputHeight }]}
                  />
                  <Pressable onPress={() => setShowPollComposer(true)} disabled={sending}
                    style={styles.inputIconButton} accessibilityRole="button" accessibilityLabel="Create a poll">
                    <Ionicons name="stats-chart" size={19} color={colors.muted} />
                  </Pressable>
                </View>
                <Pressable onPress={sendMessage} disabled={sending || (!text.trim() && !selectedMedia.length)}
                  style={[styles.sendButton, { backgroundColor: colors.accent }, (sending || (!text.trim() && !selectedMedia.length)) && styles.sendDisabled]}
                  accessibilityRole="button" accessibilityLabel="Send message">
                  {sending ? <ActivityIndicator size="small" color={ownText} /> : <Ionicons name="arrow-up" size={22} color={ownText} />}
                </Pressable>
              </View>
              <Text style={[styles.composerHint, { color: colors.muted }]}>Share up to 5 photos or videos · 50 MB each</Text>
            </View>
          </>
        )}
      </View>
      <Modal visible={showMemberList} transparent animationType="slide" onRequestClose={() => setShowMemberList(false)}>
        <View style={[styles.memberModal, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowMemberList(false)} accessibilityLabel="Close member list" />
          <View style={[styles.memberSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.memberSheetHeader}>
              <View style={styles.memberSheetCopy}>
                <Text style={[styles.memberSheetTitle, { color: colors.text }]}>Jangi members</Text>
                <Text style={[styles.memberSheetSubtitle, { color: colors.muted }]}>{onlineMembers.length} online now · {allMembers.length} total</Text>
              </View>
              {canManageChatAppearance ? (
                <Pressable onPress={() => { setAppearanceError(''); setShowAppearancePanel(true); }}
                  style={[styles.closeMemberList, { backgroundColor: colors.background }]}
                  accessibilityRole="button" accessibilityLabel="Change shared group chat appearance">
                  <Ionicons name="color-palette-outline" size={19} color={colors.accent} />
                </Pressable>
              ) : null}
              <Pressable onPress={() => setShowMemberList(false)} style={[styles.closeMemberList, { backgroundColor: colors.background }]}
                accessibilityRole="button" accessibilityLabel="Close member list">
                <Ionicons name="close" size={21} color={colors.muted} />
              </Pressable>
            </View>
            <FlatList
              data={[...allMembers].sort((first, second) => Number(onlineIds.has(second.id)) - Number(onlineIds.has(first.id))
                || first.name.localeCompare(second.name))}
              keyExtractor={(member) => member.id}
              ItemSeparatorComponent={() => <View style={[styles.memberSeparator, { backgroundColor: colors.border }]} />}
              renderItem={({ item }) => {
                const online = onlineIds.has(item.id);
                const status = online ? 'Online' : item.lastSeenAt ? formatLastSeen(item.lastSeenAt, lastSeenRefresh || Date.now()) : 'Offline';
                return (
                  <View style={styles.memberRow}>
                    <MemberAvatar member={item} size={40} colors={colors} online={online} />
                    <Text style={[styles.memberName, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
                    <View style={styles.memberStatus}>
                      <View style={[styles.memberStatusDot, { backgroundColor: online ? '#55C98B' : colors.muted }]} />
                      <Text style={[styles.memberStatusText, { color: online ? colors.success : colors.muted }]}>{status}</Text>
                    </View>
                  </View>
                );
              }}
              ListEmptyComponent={<Text style={[styles.memberEmpty, { color: colors.muted }]}>Member list is not available yet.</Text>}
              style={styles.memberList}
              contentContainerStyle={styles.memberListContent}
            />
          </View>
        </View>
      </Modal>
      <Modal visible={showAppearancePanel} transparent animationType="slide" onRequestClose={() => setShowAppearancePanel(false)}>
        <View style={[styles.memberModal, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowAppearancePanel(false)} accessibilityLabel="Close chat appearance settings" />
          <View style={[styles.appearanceSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.memberSheetHeader}>
              <View style={styles.memberSheetCopy}>
                <Text style={[styles.memberSheetTitle, { color: colors.text }]}>Group chat appearance</Text>
                <Text style={[styles.memberSheetSubtitle, { color: colors.muted }]}>Changes apply to everyone</Text>
              </View>
              <Pressable onPress={() => setShowAppearancePanel(false)} style={[styles.closeMemberList, { backgroundColor: colors.background }]}
                accessibilityRole="button" accessibilityLabel="Close chat appearance settings">
                <Ionicons name="close" size={21} color={colors.muted} />
              </Pressable>
            </View>
            <Text style={[styles.appearanceLabel, { color: colors.text }]}>Choose a shared color theme</Text>
            <View style={styles.appearancePresets}>
              {CHAT_THEME_PRESETS.map((preset) => {
                const selected = chatAppearance.preset === preset.id;
                return (
                  <Pressable key={preset.id}
                    onPress={() => { void saveChatAppearance({ ...chatAppearance, preset: preset.id }); }}
                    disabled={appearanceSaving || appearanceUploading}
                    style={[styles.appearancePreset, { backgroundColor: colors.background, borderColor: selected ? colors.accent : colors.border }]}
                    accessibilityRole="button" accessibilityLabel={`${preset.name}${selected ? ', selected' : ''}`}>
                    <View style={[styles.appearanceSwatch, { backgroundColor: preset.swatch }]} />
                    <Text style={[styles.appearancePresetText, { color: colors.text }]}>{preset.name}</Text>
                    {selected ? <Ionicons name="checkmark-circle" size={17} color={colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.appearanceLabel, { color: colors.text }]}>Chat background image</Text>
            {chatAppearance.backgroundImage ? (
              <Image source={{ uri: chatAppearance.backgroundImage }} style={styles.appearanceImagePreview} resizeMode="cover" />
            ) : (
              <Text style={[styles.appearanceHelp, { color: colors.muted }]}>No group background image is set.</Text>
            )}
            {appearanceError ? <Text style={[styles.errorText, { color: colors.danger }]}>{appearanceError}</Text> : null}
            <View style={styles.appearanceActions}>
              <Pressable onPress={chooseChatBackground} disabled={appearanceSaving || appearanceUploading}
                style={[styles.appearanceAction, { backgroundColor: colors.accent }]}>
                {appearanceUploading
                  ? <ActivityIndicator size="small" color="#FFFFFF" />
                  : <Ionicons name="image-outline" size={18} color="#FFFFFF" />}
                <Text style={styles.appearanceActionText}>{appearanceUploading ? 'Uploading image…' : 'Choose image'}</Text>
              </Pressable>
              {chatAppearance.backgroundImage ? (
                <Pressable onPress={() => { void saveChatAppearance({ ...chatAppearance, backgroundImage: null }); }}
                  disabled={appearanceSaving || appearanceUploading}
                  style={[styles.appearanceAction, { backgroundColor: colors.background }]}>
                  {appearanceSaving ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="trash-outline" size={17} color={colors.danger} />}
                  <Text style={[styles.appearanceActionText, { color: colors.danger }]}>Remove image</Text>
                </Pressable>
              ) : null}
            </View>
            {appearanceSaving ? <Text style={[styles.appearanceHelp, { color: colors.muted }]}>Saving shared appearance…</Text> : null}
          </View>
        </View>
      </Modal>
      <Modal visible={showSharedMedia} transparent animationType="slide" onRequestClose={() => setShowSharedMedia(false)}>
        <View style={[styles.memberModal, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowSharedMedia(false)} accessibilityLabel="Close shared media" />
          <View style={[styles.sharedMediaSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.memberSheetHeader}>
              <View style={styles.memberSheetCopy}>
                <Text style={[styles.memberSheetTitle, { color: colors.text }]}>Shared media</Text>
                <Text style={[styles.memberSheetSubtitle, { color: colors.muted }]}>{sharedMedia.length} photos and videos</Text>
              </View>
              <Pressable onPress={() => setShowSharedMedia(false)} style={[styles.closeMemberList, { backgroundColor: colors.background }]}
                accessibilityRole="button" accessibilityLabel="Close shared media">
                <Ionicons name="close" size={21} color={colors.muted} />
              </Pressable>
            </View>
            <FlatList
              data={sharedMedia}
              keyExtractor={(item) => item.id}
              style={styles.sharedMediaList}
              numColumns={3}
              columnWrapperStyle={styles.sharedMediaRow}
              contentContainerStyle={styles.sharedMediaGrid}
              onEndReached={() => {
                if (sharedMediaHasMore && sharedMediaCursor && !sharedMediaLoading) {
                  void loadSharedMedia(sharedMediaCursor);
                }
              }}
              onEndReachedThreshold={0.4}
              renderItem={({ item }) => {
                const preview = item.thumbnailUrl || (item.mediaType === 'image' ? item.mediaUrl : '');
                return (
                  <Pressable onPress={() => {
                    setShowSharedMedia(false);
                    setViewingMessage({ member: item.member, media: [item], createdAt: item.createdAt });
                  }} accessibilityRole="button"
                    accessibilityLabel={`View ${item.mediaType} shared by ${item.member?.name || 'a Jangi member'}`}>
                    <View style={[styles.sharedMediaTile, { width: sharedMediaTileSize, height: sharedMediaTileSize, backgroundColor: colors.mediaPlaceholder }]}>
                      {preview ? <Image source={{ uri: preview }} style={styles.sharedMediaImage} resizeMode="cover" /> : null}
                      {item.mediaType === 'video' ? (
                        <View style={styles.sharedMediaPlay}>
                          <Ionicons name="play" size={18} color="#FFFFFF" />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                );
              }}
              ListEmptyComponent={sharedMediaLoading ? (
                <ActivityIndicator color={colors.accent} style={styles.sharedMediaEmpty} />
              ) : sharedMediaError ? (
                <View style={styles.sharedMediaEmpty}>
                  <Text style={[styles.memberEmpty, { color: colors.danger }]}>{sharedMediaError}</Text>
                  <Pressable onPress={() => { void loadSharedMedia(null, true); }}
                    style={[styles.retryButton, { backgroundColor: colors.accent }]}>
                    <Text style={[styles.retryText, { color: ownText }]}>Retry</Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={[styles.memberEmpty, { color: colors.muted }]}>No shared photos or videos yet.</Text>
              )}
              ListFooterComponent={sharedMediaLoading && sharedMedia.length ? <ActivityIndicator color={colors.accent} style={styles.sharedMediaFooter} /> : null}
            />
            {sharedMediaError && sharedMedia.length ? (
              <Pressable onPress={() => { void loadSharedMedia(sharedMediaCursor); }} style={styles.sharedMediaRetry}>
                <Text style={[styles.addPollOptionText, { color: colors.danger }]}>{sharedMediaError} · Tap to retry</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
      <Modal visible={Boolean(actionMessage)} transparent animationType="slide" onRequestClose={() => setActionMessage(null)}>
        <View style={[styles.memberModal, { backgroundColor: colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setActionMessage(null)} accessibilityLabel="Close message options" />
          <View style={[styles.actionSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={[styles.sheetHandle, { backgroundColor: colors.border }]} />
            <Text style={[styles.actionTitle, { color: colors.text }]} numberOfLines={2}>
              {actionMessage?.poll?.question || actionMessage?.text || (actionMessage?.media?.length ? 'Photo or video' : 'Message options')}
            </Text>
            {!actionMessage?.deletedAt ? (
              <View style={styles.emojiActions}>
                {['❤️', '😂', '👍', '😮', '😢', '🙏'].map((emoji) => (
                  <Pressable key={emoji} onPress={() => {
                    const target = actionMessage;
                    setActionMessage(null);
                    handleReaction(target, emoji);
                  }} style={[styles.emojiButton, { backgroundColor: colors.background }]}>
                    <Text style={styles.reactionEmoji}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {!actionMessage?.deletedAt ? (
              <Pressable style={styles.actionItem} onPress={() => {
                setReplyingTo(actionMessage);
                setActionMessage(null);
              }}>
                <Ionicons name="return-up-back-outline" size={20} color={colors.accent} />
                <Text style={[styles.actionItemText, { color: colors.text }]}>Reply</Text>
              </Pressable>
            ) : null}
            {actionMessage?.poll && !actionMessage.poll.closedAt && actionMessage.member?.id === currentUserIdRef.current ? (
              <Pressable style={styles.actionItem} onPress={() => closePoll(actionMessage)}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.accent} />
                <Text style={[styles.actionItemText, { color: colors.text }]}>Close poll</Text>
              </Pressable>
            ) : null}
            {actionMessage?.member?.id === currentUserIdRef.current && !actionMessage?.deletedAt ? (
              <Pressable style={styles.actionItem} onPress={() => deleteMessage(actionMessage, true)}>
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
                <Text style={[styles.actionItemText, { color: colors.danger }]}>Delete for everyone</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.actionItem} onPress={() => deleteMessage(actionMessage, false)}>
              <Ionicons name="eye-off-outline" size={20} color={colors.muted} />
              <Text style={[styles.actionItemText, { color: colors.text }]}>Delete for me</Text>
            </Pressable>
            <Pressable onPress={() => setActionMessage(null)} style={[styles.cancelAction, { backgroundColor: colors.background }]}>
              <Text style={[styles.actionItemText, { color: colors.muted }]}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={showPollComposer} transparent animationType="slide" onRequestClose={() => setShowPollComposer(false)}>
        <KeyboardAvoidingView style={[styles.memberModal, { backgroundColor: colors.overlay }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowPollComposer(false)} accessibilityLabel="Close poll creator" />
          <View style={[styles.pollSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={[styles.sheetHandle, { backgroundColor: colors.border }]} />
            <Text style={[styles.memberSheetTitle, { color: colors.text }]}>Create a poll</Text>
            <TextInput value={pollQuestion} onChangeText={setPollQuestion} maxLength={160}
              placeholder="Ask a question" placeholderTextColor={colors.muted}
              style={[styles.pollInput, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} />
            <FlatList
              data={pollOptions}
              keyExtractor={(_option, index) => `poll-option-${index}`}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item, index }) => (
                <View style={styles.pollInputRow}>
                  <TextInput value={item} onChangeText={(value) => setPollOptions((current) => current.map((option, itemIndex) => itemIndex === index ? value : option))}
                    maxLength={80} placeholder={`Option ${index + 1}`} placeholderTextColor={colors.muted}
                    style={[styles.pollInput, styles.pollOptionInput, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]} />
                  {pollOptions.length > 2 ? (
                    <Pressable onPress={() => setPollOptions((current) => current.filter((_option, itemIndex) => itemIndex !== index))}
                      accessibilityRole="button" accessibilityLabel={`Remove option ${index + 1}`}>
                      <Ionicons name="close-circle" size={22} color={colors.muted} />
                    </Pressable>
                  ) : null}
                </View>
              )}
              style={styles.pollOptionList}
            />
            {pollOptions.length < 10 ? (
              <Pressable onPress={() => setPollOptions((current) => [...current, ''])} style={styles.addPollOption}>
                <Ionicons name="add-circle-outline" size={19} color={colors.accent} />
                <Text style={[styles.addPollOptionText, { color: colors.accent }]}>Add option</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setAllowMultipleVotes((current) => !current)} style={styles.multipleChoiceRow}>
              <Ionicons name={allowMultipleVotes ? 'checkbox' : 'square-outline'} size={20} color={colors.accent} />
              <Text style={[styles.memberName, { color: colors.text }]}>Allow multiple answers</Text>
            </Pressable>
            {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
            <View style={styles.pollActions}>
              <Pressable onPress={() => setShowPollComposer(false)} style={[styles.cancelAction, styles.pollCancel, { backgroundColor: colors.background }]}>
                <Text style={[styles.actionItemText, { color: colors.muted }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={createPoll} disabled={sending} style={[styles.createPollButton, { backgroundColor: colors.accent }]}>
                {sending ? <ActivityIndicator size="small" color={ownText} /> : <Text style={[styles.voteButtonText, { color: ownText }]}>Create poll</Text>}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <ReadReceiptsModal
        message={readDetailsMessage}
        members={memberDirectory}
        currentUserId={currentUserIdRef.current}
        colors={colors}
        onClose={() => setReadDetailsMessageId(null)}
      />
      {liveCall ? (
        <ChatVideoCall
          visible
          serverUrl={liveCall.serverUrl}
          token={liveCall.token}
          call={callState?.roomName === liveCall.call.roomName ? callState : liveCall.call}
          currentUserId={currentUserIdRef.current}
          colors={colors}
          onLeave={() => { void closeGroupCall(false); }}
          onEnd={() => { void closeGroupCall(true); }}
        />
      ) : null}
      {viewingMessage ? <GalleryViewer post={viewingMessage} onClose={() => setViewingMessage(null)} /> : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  chatFrame: { flex: 1, width: '100%', maxWidth: 920, alignSelf: 'center' },
  messageStage: { flex: 1, minHeight: 0, overflow: 'hidden' },
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  headerTap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  groupAvatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)' },
  headerCopy: { flex: 1, minWidth: 0, justifyContent: 'center' },
  headerTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  headerSubtitle: { color: '#E1F2EE', fontSize: 11, marginTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 4 },
  headerActionButton: { width: 38, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  activeCallButton: { backgroundColor: 'rgba(0,0,0,0.2)' },
  avatar: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  avatarStatus: { position: 'absolute', width: 10, height: 10, right: -1, bottom: -1, borderWidth: 2, borderRadius: 5 },
  avatarInitial: { fontWeight: '800' },
  messages: { flex: 1 },
  messageList: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  dateDivider: { alignItems: 'center', justifyContent: 'center', marginVertical: 10 },
  dateText: { overflow: 'hidden', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5, fontSize: 10, fontWeight: '700' },
  messageRow: { position: 'relative', flexDirection: 'row', alignItems: 'flex-end', gap: 7, marginBottom: 5 },
  messageRowOwn: { justifyContent: 'flex-end' },
  messageRowWithReactions: { marginBottom: 18 },
  groupedMessageRow: { marginTop: -4 },
  avatarSpacer: { width: 30, height: 1 },
  bubble: { flexShrink: 1, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6, gap: 3 },
  bubbleOwnTail: { borderBottomRightRadius: 2 },
  bubbleOwnGrouped: { borderBottomRightRadius: 8 },
  bubbleOtherTail: { borderBottomLeftRadius: 2 },
  bubbleOtherGrouped: { borderBottomLeftRadius: 8 },
  messageMeta: { minHeight: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 1 },
  sender: { fontSize: 11, fontWeight: '800', flexShrink: 1 },
  messageText: { fontSize: 14, lineHeight: 19, flexShrink: 1 },
  deletedMessage: { fontSize: 13, fontStyle: 'italic', paddingVertical: 2 },
  replyPreview: { borderLeftWidth: 3, borderRadius: 4, paddingHorizontal: 7, paddingVertical: 4, marginBottom: 4, gap: 2 },
  replyName: { fontSize: 10, fontWeight: '800' },
  replyText: { fontSize: 11 },
  linkPreviewCard: { maxWidth: '100%', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, marginTop: 4 },
  linkPreviewImage: { width: '100%' },
  linkPreviewCopy: { paddingHorizontal: 8, paddingVertical: 7, gap: 3 },
  linkPreviewSite: { fontSize: 10, fontWeight: '700' },
  linkPreviewTitle: { fontSize: 12, fontWeight: '800', lineHeight: 16 },
  linkPreviewDescription: { fontSize: 11, lineHeight: 15 },
  linkPreviewUrl: { fontSize: 9, marginTop: 1 },
  pollCard: { borderWidth: 1, borderRadius: 10, padding: 8, marginTop: 4, gap: 6 },
  pollQuestion: { fontSize: 14, fontWeight: '800', lineHeight: 19, marginBottom: 1 },
  pollOption: { borderWidth: 1, borderRadius: 8, padding: 7, gap: 5 },
  pollOptionHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pollOptionText: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: '600' },
  pollCount: { fontSize: 10, fontWeight: '700' },
  pollTrack: { height: 4, borderRadius: 3, overflow: 'hidden' },
  pollFill: { height: '100%', borderRadius: 3 },
  pollVoters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5, marginTop: 1 },
  pollVoter: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 99, paddingRight: 7 },
  pollVoterName: { flexShrink: 1, fontSize: 10, fontWeight: '600' },
  voteButton: { alignSelf: 'flex-start', borderRadius: 99, paddingHorizontal: 14, paddingVertical: 7, marginTop: 2 },
  voteButtonText: { fontSize: 12, fontWeight: '800' },
  pollFootnote: { fontSize: 10, marginTop: 1 },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  sharedMedia: { borderRadius: 8, overflow: 'hidden', borderWidth: 1 },
  sharedImage: { width: '100%', height: '100%' },
  videoPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  videoBadge: { position: 'absolute', top: 7, right: 7, width: 25, height: 25, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.58)' },
  messageFooter: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 4, marginTop: 2 },
  readStatus: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 2 },
  readStatusCount: { fontSize: 9, fontWeight: '700' },
  messageTime: { fontSize: 10 },
  reactionsRow: { position: 'absolute', bottom: -11, zIndex: 2, flexDirection: 'row', flexWrap: 'wrap', gap: 3, maxWidth: '85%' },
  reactionsOwn: { right: 0, justifyContent: 'flex-end' },
  reactionsOther: { left: 37, justifyContent: 'flex-start' },
  reactionChip: { minHeight: 22, flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1 },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { fontSize: 9, fontWeight: '800' },
  loadEarlier: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, marginBottom: 10, borderWidth: 1, borderRadius: 99 },
  loadEarlierText: { fontSize: 11, fontWeight: '700' },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  emptyState: { alignItems: 'center', alignSelf: 'center', maxWidth: 300, paddingHorizontal: 20, paddingVertical: 34 },
  emptyIcon: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  emptyCopy: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 7 },
  loadingState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  stateText: { textAlign: 'center', fontSize: 14, lineHeight: 20 },
  retryButton: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 99, marginTop: 3 },
  retryText: { fontSize: 13, fontWeight: '800' },
  composerWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 9, paddingTop: 8, paddingBottom: Platform.OS === 'ios' ? 8 : 9 },
  noticeText: { fontSize: 11, textAlign: 'center', paddingBottom: 6 },
  mentionSuggestions: { maxHeight: 250, borderWidth: 1, borderRadius: 14, marginBottom: 8, overflow: 'hidden' },
  mentionRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, paddingVertical: 6 },
  mentionCopy: { flex: 1, minWidth: 0, gap: 2 },
  mentionName: { fontSize: 13, fontWeight: '700' },
  mentionStatus: { fontSize: 10 },
  mentionEmpty: { paddingHorizontal: 12, paddingVertical: 14, fontSize: 12, textAlign: 'center' },
  summaryPreview: { borderWidth: 1, borderRadius: 14, padding: 10, marginBottom: 8, gap: 8 },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  summaryIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  summaryHeaderCopy: { flex: 1, minWidth: 0, gap: 2 },
  summaryTitle: { fontSize: 12, fontWeight: '800' },
  summarySubtitle: { fontSize: 10 },
  summaryLoading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  summaryBody: { fontSize: 11, lineHeight: 16 },
  summaryAccessNote: { fontSize: 10, lineHeight: 14 },
  summaryAction: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 10, borderRadius: 10 },
  summaryActionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  selectedStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingBottom: 8 },
  selectedTile: { width: 54, height: 54, borderRadius: 9, overflow: 'hidden', borderWidth: 1 },
  selectedImage: { width: '100%', height: '100%' },
  removeMedia: { position: 'absolute', top: 3, right: 3, width: 19, height: 19, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.68)' },
  uploadProgress: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 8 },
  progressText: { fontSize: 11, fontWeight: '700' },
  errorText: { fontSize: 12, marginBottom: 7 },
  replyComposer: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 7, marginBottom: 7 },
  replyComposerAccent: { width: 3, height: 31, borderRadius: 2 },
  replyComposerCopy: { flex: 1, minWidth: 0, gap: 2 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  inputGroup: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'flex-end', borderRadius: 23, paddingHorizontal: 4, paddingVertical: 3 },
  inputIconButton: { width: 36, height: 38, alignItems: 'center', justifyContent: 'center' },
  composerInput: { flex: 1, minWidth: 0, minHeight: 38, maxHeight: 110, paddingHorizontal: 5, paddingTop: 9, paddingBottom: 7, fontSize: 15 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.55 },
  composerHint: { fontSize: 9, textAlign: 'center', marginTop: 5 },
  typingIndicator: { maxWidth: '90%', minHeight: 30, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, marginHorizontal: 12, marginBottom: 4, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 15 },
  typingIndicatorText: { flexShrink: 1, fontSize: 11, fontWeight: '700' },
  memberModal: { flex: 1, justifyContent: 'flex-end' },
  memberSheet: { maxHeight: '82%', minHeight: 280, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 14 },
  appearanceSheet: { maxHeight: '86%', minHeight: 380, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 16 },
  memberSheetHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  memberSheetCopy: { flex: 1 },
  memberSheetTitle: { fontSize: 19, fontWeight: '800' },
  memberSheetSubtitle: { fontSize: 12, marginTop: 3 },
  appearanceLabel: { fontSize: 12, fontWeight: '800', marginTop: 7, marginBottom: 7 },
  appearancePresets: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  appearancePreset: { width: '48%', minHeight: 43, flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1.5, borderRadius: 11, paddingHorizontal: 8 },
  appearanceSwatch: { width: 18, height: 18, borderRadius: 9 },
  appearancePresetText: { flex: 1, fontSize: 11, fontWeight: '700' },
  appearanceImagePreview: { width: '100%', height: 86, borderRadius: 10 },
  appearanceHelp: { fontSize: 11, lineHeight: 16 },
  appearanceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  appearanceAction: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 11 },
  appearanceActionText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },
  closeMemberList: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  memberList: { flexGrow: 0 },
  memberListContent: { paddingBottom: 12 },
  memberRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 11 },
  memberName: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '700' },
  memberStatus: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '46%' },
  memberStatusDot: { width: 7, height: 7, borderRadius: 4 },
  memberStatusText: { flexShrink: 1, fontSize: 10, fontWeight: '700' },
  memberSeparator: { height: StyleSheet.hairlineWidth, marginLeft: 51 },
  memberEmpty: { textAlign: 'center', paddingVertical: 28, fontSize: 13 },
  readReceiptSheet: { maxHeight: '82%', minHeight: 280, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 14 },
  readReceiptHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  readReceiptPreview: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, fontSize: 13, fontWeight: '600' },
  receiptMemberRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 11 },
  receiptMemberCopy: { flex: 1, minWidth: 0, gap: 3 },
  receiptMemberName: { fontSize: 13, fontWeight: '700' },
  receiptMemberStatus: { fontSize: 10 },
  sharedMediaSheet: { width: '100%', maxWidth: 720, maxHeight: '84%', minHeight: 280, alignSelf: 'center', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 18, paddingHorizontal: 16, paddingBottom: 14 },
  sharedMediaList: { flex: 1 },
  sharedMediaGrid: { flexGrow: 1, paddingBottom: 10 },
  sharedMediaRow: { justifyContent: 'flex-start', gap: 6, marginBottom: 6 },
  sharedMediaTile: { overflow: 'hidden', borderWidth: 1, borderColor: '#667781', borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  sharedMediaImage: { width: '100%', height: '100%' },
  sharedMediaPlay: { position: 'absolute', width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.58)' },
  sharedMediaEmpty: { alignItems: 'center', paddingVertical: 28, gap: 10 },
  sharedMediaFooter: { paddingVertical: 12 },
  sharedMediaRetry: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  actionSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 12, paddingHorizontal: 18, paddingBottom: 18, gap: 4 },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 5 },
  actionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 5 },
  emojiActions: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, marginBottom: 3 },
  emojiButton: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  actionItem: { minHeight: 45, flexDirection: 'row', alignItems: 'center', gap: 12 },
  actionItemText: { fontSize: 14, fontWeight: '600' },
  cancelAction: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 12, marginTop: 5 },
  pollSheet: { maxHeight: '85%', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, paddingTop: 13, paddingHorizontal: 18, paddingBottom: 17 },
  pollInput: { minHeight: 43, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, fontSize: 14, marginTop: 9 },
  pollInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pollOptionInput: { flex: 1, minWidth: 0 },
  pollOptionList: { flexGrow: 0, maxHeight: 240 },
  addPollOption: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 9 },
  addPollOptionText: { fontSize: 12, fontWeight: '700' },
  multipleChoiceRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9 },
  pollActions: { flexDirection: 'row', gap: 9, marginTop: 8 },
  pollCancel: { flex: 1 },
  createPollButton: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 12, marginTop: 5 },
});

import cron from 'node-cron';
import ExpoPushReceipt from '../models/ExpoPushReceipt.js';
import Notification from '../models/Notification.js';
import PushDevice from '../models/PushDevice.js';
import WebPushSubscription from '../models/WebPushSubscription.js';
import User from '../models/User.js';
import { sendWebPushNotification } from './webPush.js';

const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPT_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const MAX_BATCH_SIZE = 100;
const MAX_RECEIPT_AGE_MS = 24 * 60 * 60 * 1000;
const RECEIPT_DELAY_MS = 15 * 60 * 1000;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function postExpo(url, body, { env = {}, fetchImpl = fetch }) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
          ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(body),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`Expo Push Service returned HTTP ${response.status}`);
        if (attempt < 2) {
          await delay(400 * (2 ** attempt));
          continue;
        }
        throw lastError;
      }
      const result = await response.json();
      if (!response.ok) {
        const error = new Error(result.errors?.[0]?.message || `Expo Push Service returned HTTP ${response.status}`);
        error.retryable = false;
        throw error;
      }
      return result;
    } catch (error) {
      lastError = error;
      if (attempt === 2 || error.retryable === false) throw error;
      await delay(400 * (2 ** attempt));
    }
  }
  throw lastError || new Error('Expo Push Service request failed');
}

export async function sendExpoPushBatch(messages, options = {}) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_BATCH_SIZE) {
    throw new TypeError(`Expo push batches must contain between 1 and ${MAX_BATCH_SIZE} messages`);
  }
  const result = await postExpo(SEND_URL, messages, options);
  if (!Array.isArray(result.data) || result.data.length !== messages.length) {
    throw new Error('Expo Push Service returned an unexpected ticket response');
  }
  return result.data;
}

function messagePreview(message) {
  if (message.type === 'poll') return 'Shared a poll';
  if (message.text) return message.text.slice(0, 160);
  if (message.media?.length > 1) return `Shared ${message.media.length} photos or videos`;
  return message.media?.[0]?.mediaType === 'video' ? 'Shared a video' : 'Shared a photo';
}

export async function notifyChatMembers({
  message,
  sender,
  suppressedUserIds = [],
  env,
  dependencies = {},
}) {
  const users = dependencies.users || User;
  const pushDevices = dependencies.pushDevices || PushDevice;
  const notifications = dependencies.notifications || Notification;
  const receipts = dependencies.receipts || ExpoPushReceipt;
  const fetchImpl = dependencies.fetchImpl || fetch;

  const excludedIds = [...new Set([String(sender.id), ...suppressedUserIds])];
  const recipients = await users.find({
    status: 'approved',
    _id: { $nin: excludedIds },
  }).select('_id').lean();
  if (!recipients.length) return;

  const notificationDocuments = await notifications.insertMany(recipients.map((recipient) => ({
    recipient: recipient._id,
    type: 'chat_message',
    title: 'Jangi community',
    body: `${sender.name}: ${messagePreview(message)}`,
    data: { kind: 'chat_message', messageId: String(message._id) },
  })));
  const recipientIds = recipients.map((recipient) => recipient._id);
  const devices = await pushDevices.find({ user: { $in: recipientIds } }).select('user token').lean();
  if (!devices.length) return;

  const tickets = [];
  const ticketDevices = [];
  for (let offset = 0; offset < devices.length; offset += MAX_BATCH_SIZE) {
    const batch = devices.slice(offset, offset + MAX_BATCH_SIZE);
    const messages = batch.map((device) => ({
      to: device.token,
      sound: 'default',
      title: 'Jangi community',
      body: `${sender.name}: ${messagePreview(message)}`,
      data: { kind: 'chat_message', messageId: String(message._id) },
      channelId: 'chat-messages',
      priority: 'high',
    }));
    const batchTickets = await sendExpoPushBatch(messages, { env, fetchImpl });
    tickets.push(...batchTickets);
    ticketDevices.push(...batch);
    for (let index = 0; index < batch.length; index += 1) {
      const ticket = batchTickets[index];
      if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
        await pushDevices.deleteOne({ token: batch[index].token });
      } else if (ticket.status === 'error') {
        console.error('Expo rejected a chat notification:', ticket.message || ticket.details?.error || 'Unknown push error');
      }
    }
  }

  const acceptedRecipientIds = new Set();
  const pendingReceipts = [];
  for (let index = 0; index < tickets.length; index += 1) {
    const ticket = tickets[index];
    if (ticket.status !== 'ok') continue;
    const device = ticketDevices[index];
    acceptedRecipientIds.add(String(device.user));
    pendingReceipts.push({ ticketId: ticket.id, token: device.token, user: device.user });
  }
  if (acceptedRecipientIds.size) {
    await notifications.updateMany({
      _id: { $in: notificationDocuments
        .filter((notification) => acceptedRecipientIds.has(String(notification.recipient)))
        .map((notification) => notification._id) },
    }, { $set: { pushSentAt: new Date() } });
  }
  if (pendingReceipts.length) {
    try {
      await receipts.insertMany(pendingReceipts, { ordered: false });
    } catch (error) {
      console.error('Unable to store Expo push receipts for later delivery checks:', error);
    }
  }
}

export async function notifyChatCallMembers({
  call,
  caller,
  suppressedUserIds = [],
  env,
  dependencies = {},
}) {
  const users = dependencies.users || User;
  const pushDevices = dependencies.pushDevices || PushDevice;
  const webPushSubscriptions = dependencies.webPushSubscriptions || WebPushSubscription;
  const receipts = dependencies.receipts || ExpoPushReceipt;
  const fetchImpl = dependencies.fetchImpl || fetch;
  const sendPushBatch = dependencies.sendExpoPushBatch
    || ((messages) => sendExpoPushBatch(messages, { env, fetchImpl }));
  const sendWebPush = dependencies.sendWebPushNotification
    || ((subscription, payload) => sendWebPushNotification(subscription, payload, {
      env,
      webPushClient: dependencies.webPushClient,
    }));
  const excludedIds = [String(caller.id)];
  const recipients = await users.find({
    status: 'approved',
    _id: { $nin: excludedIds },
  }).select('_id').lean();
  if (!recipients.length) return;

  const recipientIds = recipients.map((recipient) => recipient._id);
  const suppressedIds = new Set(suppressedUserIds.map(String));
  const nativeRecipientIds = recipientIds.filter((id) => !suppressedIds.has(String(id)));
  const devices = nativeRecipientIds.length
    ? await pushDevices.find({ user: { $in: nativeRecipientIds } }).select('user token').lean()
    : [];
  const webSubscriptions = env?.WEB_PUSH_VAPID_PUBLIC_KEY && env?.WEB_PUSH_VAPID_PRIVATE_KEY
    ? await webPushSubscriptions.find({ user: { $in: recipientIds } }).lean()
    : [];

  const pendingReceipts = [];
  for (let offset = 0; offset < devices.length; offset += MAX_BATCH_SIZE) {
    const batch = devices.slice(offset, offset + MAX_BATCH_SIZE);
    const messages = batch.map((device) => ({
      to: device.token,
      sound: 'default',
      title: 'Incoming Jangi group call',
      body: `${caller.name} is calling the Jangi group.`,
      data: { kind: 'incoming_call', roomName: call.roomName },
      channelId: 'chat-messages',
      priority: 'high',
    }));
    let tickets;
    try {
      tickets = await sendPushBatch(messages);
    } catch (error) {
      console.error('Unable to send Expo group call notifications:', error);
      continue;
    }
    if (!Array.isArray(tickets) || tickets.length !== batch.length) {
      console.error('Expo Push Service returned an unexpected call notification response');
      continue;
    }
    for (let index = 0; index < batch.length; index += 1) {
      const ticket = tickets[index];
      const device = batch[index];
      if (ticket.status === 'ok') {
        pendingReceipts.push({ ticketId: ticket.id, token: device.token, user: device.user });
      } else if (ticket.details?.error === 'DeviceNotRegistered') {
        await pushDevices.deleteOne({ token: device.token, user: device.user });
      } else {
        console.error('Expo rejected a group call notification:', ticket.message || ticket.details?.error || 'Unknown push error');
      }
    }
  }

  if (pendingReceipts.length) {
    try {
      await receipts.insertMany(pendingReceipts, { ordered: false });
    } catch (error) {
      console.error('Unable to store Expo call notification receipts for later delivery checks:', error);
    }
  }

  await Promise.all(webSubscriptions.map(async (subscription) => {
    try {
      await sendWebPush(subscription, {
        kind: 'incoming_call',
        title: 'Incoming Jangi group call',
        body: `${caller.name} is calling the Jangi group.`,
        callerName: caller.name,
        roomName: call.roomName,
      });
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await webPushSubscriptions.deleteOne({ endpoint: subscription.endpoint, user: subscription.user });
        return;
      }
      console.error('Unable to send a browser group call notification:', error);
    }
  }));
}

export async function processExpoPushReceipts({
  now = new Date(),
  env,
  dependencies = {},
} = {}) {
  const receipts = dependencies.receipts || ExpoPushReceipt;
  const pushDevices = dependencies.pushDevices || PushDevice;
  const fetchImpl = dependencies.fetchImpl || fetch;
  const readyBefore = new Date(now.getTime() - RECEIPT_DELAY_MS);
  const expiredBefore = new Date(now.getTime() - MAX_RECEIPT_AGE_MS);
  const ready = await receipts.find({ createdAt: { $lte: readyBefore, $gt: expiredBefore } })
    .sort({ createdAt: 1 })
    .limit(1000)
    .lean();

  for (let offset = 0; offset < ready.length; offset += 1000) {
    const batch = ready.slice(offset, offset + 1000);
    const response = await postExpo(RECEIPT_URL, { ids: batch.map((receipt) => receipt.ticketId) }, { env, fetchImpl });
    const deliveredIds = [];
    for (const receipt of batch) {
      const result = response.data?.[receipt.ticketId];
      if (!result) continue;
      deliveredIds.push(receipt.ticketId);
      if (result.status === 'error' && result.details?.error === 'DeviceNotRegistered') {
        await pushDevices.deleteOne({ token: receipt.token, user: receipt.user });
      } else if (result.status === 'error') {
        console.error('Expo push receipt reported a delivery error:', result.message || result.details?.error || 'Unknown receipt error');
      }
    }
    if (deliveredIds.length) await receipts.deleteMany({ ticketId: { $in: deliveredIds } });
  }

  const expired = await receipts.deleteMany({ createdAt: { $lte: expiredBefore } });
  if (expired.deletedCount) console.warn(`Removed ${expired.deletedCount} expired Expo push receipts without delivery results.`);
}

export function startExpoPushReceiptPolling(env) {
  return cron.schedule('*/15 * * * *', () => {
    processExpoPushReceipts({ env }).catch((error) => {
      console.error('Unable to process Expo push receipts:', error);
    });
  });
}

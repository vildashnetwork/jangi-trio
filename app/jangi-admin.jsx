import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../src/api';
import { useCelebration } from '../src/celebration';
import { formatFCFA } from '../src/components';
import { useAppTheme } from '../src/theme';

const STEPS = ['Scheduled', 'Roster', 'Active', 'Draws'];
const TABS = ['Cycles', 'Roster', 'Payments', 'Payout schedule', 'Members', 'Payment rules', 'Savings'];

const objectId = (value) => String(value?._id || value);
const dateInputValue = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDateInput = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const initials = (name = 'M') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function WebDateInput({ value, onChange, min, max, disabled, accessibilityLabel, colors }) {
  return (
    <input
      type="date"
      value={value}
      min={min}
      max={max}
      disabled={disabled}
      aria-label={accessibilityLabel}
      onChange={(event) => onChange(event.currentTarget.value)}
      style={{
        boxSizing: 'border-box',
        width: '100%',
        minHeight: 48,
        padding: '12px 14px',
        border: `1px solid ${colors.border}`,
        borderRadius: 10,
        color: colors.text,
        backgroundColor: colors.surface,
        fontSize: 14,
      }}
    />
  );
}

function getNextJangiPayoutPosition(cycle, payouts) {
  const payoutByMember = new Map(payouts.map((payout) => [objectId(payout.member), payout]));
  const drawByPosition = new Map((cycle?.drawResults || []).map((draw) => [draw.position, draw]));
  for (let position = 1; position <= (cycle?.participants?.length || 0); position += 1) {
    const draw = drawByPosition.get(position);
    if (!draw || payoutByMember.get(objectId(draw.member))?.status !== 'disbursed') return position;
  }
  return null;
}

function Button({ label, onPress, disabled, variant = 'gold' }) {
  const { colors, mode } = useAppTheme();
  const s = useMemo(() => makeStyles(colors, mode), [colors, mode]);
  const variantStyle = variant === 'danger' ? s.dangerButton : variant === 'outline' ? s.outlineButton : s.primaryButton;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [s.button, variantStyle, disabled && s.disabled, pressed && s.pressed]}
    >
      <Text style={[s.buttonText, { color: variant === 'outline' ? colors.accent : mode === 'dark' ? colors.text : '#FFFFFF' }, variant === 'danger' && s.dangerButtonText]}>{label}</Text>
    </Pressable>
  );
}

const Avatar = ({ name }) => {
  const { colors } = useAppTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return <View style={s.avatar}><Text style={[s.avatarText, { color: colors.accent }]}>{initials(name)}</Text></View>;
};

export default function JangiAdmin() {
  const { colors, mode } = useAppTheme();
  const { showCelebration } = useCelebration();
  const s = useMemo(() => makeStyles(colors, mode), [colors, mode]);
  const insets = useSafeAreaInsets();
  const [isAdmin, setIsAdmin] = useState(false);
  const [cycles, setCycles] = useState([]);
  const [members, setMembers] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [contributions, setContributions] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [selectedCycleId, setSelectedCycleId] = useState(null);
  const [editingCycleId, setEditingCycleId] = useState(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [cycleName, setCycleName] = useState('');
  const [startDate, setStartDate] = useState(() => dateInputValue(new Date(Date.now() + 86400000)));
  const [pendingDate, setPendingDate] = useState(() => new Date(Date.now() + 86400000));
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [payoutDatePickerVisible, setPayoutDatePickerVisible] = useState(false);
  const [payoutPendingDate, setPayoutPendingDate] = useState(() => startOfToday());
  const [payoutDraft, setPayoutDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState(0);
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [paymentDueDay, setPaymentDueDay] = useState('30');
  const [dailyLateFee, setDailyLateFee] = useState('500');
  const [savingsAdminData, setSavingsAdminData] = useState({ accounts: [], pendingDeposits: [] });
  const [savingsPayoutAmounts, setSavingsPayoutAmounts] = useState({});

  const load = useCallback(async () => {
    setError('');
    try {
      const user = await api('/auth/me');
      const admin = user?.permissions?.includes('*') || user?.roles?.includes('president_admin');
      setIsAdmin(Boolean(admin));
      if (!admin) return;
      const [cycleList, eligible, payments, pendingAccounts, payoutList, paymentPolicy, savingsData] = await Promise.all([
        api('/jangi/cycles'),
        api('/jangi/eligible-members'),
        api('/contributions?scope=all'),
        api('/admin/members?status=pending'),
        api('/payouts?scope=all'),
        api('/admin/settings/jangiPaymentPolicy'),
        api('/savings/admin'),
      ]);
      setCycles(cycleList);
      setMembers(eligible);
      setContributions(payments);
      setAccounts(pendingAccounts);
      setPayouts(payoutList);
      setPaymentDueDay(String(paymentPolicy.dueDay));
      setDailyLateFee(String(paymentPolicy.dailyLateFee));
      setSavingsAdminData(savingsData);
      setSelectedCycleId((current) => (
        cycleList.some((c) => c._id === current)
          ? current
          : cycleList.find((c) => c.isCurrent)?._id || cycleList[0]?._id || null
      ));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const cycle = cycles.find((c) => c._id === selectedCycleId);
  const editingCycle = editingCycleId === cycle?._id;
  const activeCycleEdit = editingCycle && cycle.status === 'active';
  const cycleDateMin = activeCycleEdit ? undefined : dateInputValue(startOfToday());
  const cycleDateMax = activeCycleEdit ? dateInputValue(new Date()) : undefined;
  const cycleHasActivity = Boolean(cycle?.drawResults?.length || cycle?.drawResetCount)
    || contributions.some((payment) => objectId(payment.cycle) === String(cycle?._id));
  const participants = cycle?.participants || [];
  const draws = cycle?.drawResults?.length || 0;
  const cyclePayments = contributions.filter((payment) => objectId(payment.cycle) === String(cycle?._id));
  const cyclePayouts = payouts.filter((payout) => objectId(payout.cycle) === String(cycle?._id));
  const payoutOrder = [...(cycle?.drawResults || [])].sort((a, b) => a.position - b.position);
  const nextPayoutPosition = getNextJangiPayoutPosition(cycle, cyclePayouts);
  const confirmedPaid = cyclePayments.filter((payment) => payment.status === 'confirmed')
    .reduce((sum, payment) => sum + (Number(payment.amountPaid) || 0), 0);
  const awaitingReview = cyclePayments.filter((payment) => payment.status === 'submitted')
    .reduce((sum, payment) => sum + (Number(payment.amountPaid) || 0), 0);
  const totalReceived = contributions.filter((payment) => payment.status === 'confirmed')
    .reduce((sum, payment) => sum + (Number(payment.amountPaid) || 0), 0);
  const paidOutTotal = cyclePayouts.filter((payout) => payout.status === 'disbursed')
    .reduce((sum, payout) => sum + (Number(payout.amount) || 0), 0);
  const contributionBalance = confirmedPaid - paidOutTotal;
  const rejectedTotal = cyclePayments.filter((payment) => payment.status === 'rejected')
    .reduce((sum, payment) => sum + (Number(payment.amountPaid) || 0), 0);
  const paymentMemberIds = new Set(cyclePayments.map((payment) => objectId(payment.member)));
  const participantsWithoutPayments = participants.filter((member) => !paymentMemberIds.has(objectId(member)));
  const participantIds = new Set(participants.map(objectId));
  const available = members.filter((m) => !participantIds.has(objectId(m)));
  const query = search.trim().toLowerCase();
  const shown = available.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(query));
  const allShownSelected = shown.length > 0 && shown.every((m) => selectedMemberIds.includes(objectId(m)));
  const pending = contributions.filter((p) => p.status === 'submitted');
  const pendingAccounts = accounts.filter((account) => account.status === 'pending');
  const pendingTotal = pending.reduce((sum, p) => sum + (Number(p.amountPaid) || 0), 0);
  const allDrawn = participants.length > 0 && draws === participants.length;
  const tooEarly = Boolean(cycle) && new Date(cycle.startDate).getTime() > Date.now();
  const step = !cycle ? 0 : cycle.status === 'active'
    ? (allDrawn ? 4 : 3)
    : cycle.status !== 'planned' ? 4 : !cycle.rosterLockedAt ? 1 : 2;

  const perform = async (action, message, celebration) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await load();
      setNotice(message);
      if (celebration) showCelebration(celebration);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const createCycle = () => perform(async () => {
    const name = cycleName.trim();
    if (name.length < 2) throw new Error('Enter a cycle name with at least 2 characters.');
    const date = new Date(`${startDate}T00:00:00.000Z`);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== startDate || date < today) {
      throw new Error('Choose a valid date that is today or in the future.');
    }
    const created = await api('/jangi/cycles', { method: 'POST', body: JSON.stringify({ name, startDate: date.toISOString(), durationMonths: 6 }) });
    setCycleName('');
    setSelectedCycleId(created._id);
  }, 'Six-month Jangi cycle scheduled.');

  const beginCycleEdit = () => {
    setCycleName(cycle.name);
    setStartDate(dateInputValue(new Date(cycle.startDate)));
    setEditingCycleId(cycle._id);
  };

  const cancelCycleEdit = () => {
    setEditingCycleId(null);
    setCycleName('');
  };

  const saveCycleEdit = () => perform(async () => {
    const name = cycleName.trim();
    if (name.length < 2) throw new Error('Enter a cycle name with at least 2 characters.');
    const changes = { name };
    if (!cycleHasActivity) {
      const start = new Date(`${startDate}T00:00:00.000Z`);
      if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== startDate) {
        throw new Error('Choose a valid cycle start date.');
      }
      if (cycle.status === 'planned') {
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (start < today) throw new Error('A planned cycle cannot start in the past.');
      } else if (start > new Date()) {
        throw new Error('An active cycle cannot start in the future.');
      }
      changes.startDate = start.toISOString();
    }
    await api(`/jangi/cycles/${editingCycleId}`, { method: 'PATCH', body: JSON.stringify(changes) });
    setEditingCycleId(null);
    setCycleName('');
  }, 'Cycle updated.');

  const selectCurrent = () => perform(
    () => api(`/jangi/cycles/${cycle._id}/select`, { method: 'PUT' }),
    'This Jangi is now shown to members on Home and the Jangi tab.',
  );

  const addMembers = () => perform(async () => {
    await api(`/jangi/cycles/${cycle._id}/participants`, { method: 'PUT', body: JSON.stringify({ memberIds: selectedMemberIds }) });
    setSelectedMemberIds([]);
  }, 'Selected members added to the cycle.');

  const lockRoster = () => setConfirm({
    title: 'Lock this roster?', body: `${participants.length} member(s) are on the roster. Draws open after the cycle is activated.`, action: 'Lock roster',
    run: () => perform(() => api(`/jangi/cycles/${cycle._id}/lock-roster`, { method: 'POST' }), 'Member roster locked. Draws open after cycle activation.'),
  });

  const activate = () => setConfirm({
    title: 'Activate cycle?', body: `${cycle.name} will start running.`, action: 'Activate',
    run: () => perform(() => api(`/jangi/cycles/${cycle._id}/activate`, { method: 'POST' }), 'Jangi cycle activated.'),
  });

  const resetDraws = () => setConfirm({
    title: 'Reset existing draw positions?',
    body: `${draws} existing position(s) will be cleared so every member can draw a provisional spot and keep it or shuffle once more. Previous results will be preserved in the cycle history. This cannot be done after a payout or ballot has been created.`,
    action: 'Reset draws',
    run: () => perform(
      () => api(`/jangi/cycles/${cycle._id}/reset-draws`, { method: 'POST' }),
      'Existing positions were preserved in history and the two-chance draw is ready.',
    ),
  });

  const openPayoutDatePicker = () => {
    if (!payoutDraft) return;
    const value = payoutDraft.scheduledDate;
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value,
        mode: 'date',
        display: 'calendar',
        minimumDate: startOfToday(),
        onValueChange: (_event, date) => {
          if (date) setPayoutDraft((current) => current && ({ ...current, scheduledDate: date }));
        },
      });
      return;
    }
    setPayoutPendingDate(value);
    setPayoutDatePickerVisible(true);
  };

  const savePayoutSchedule = () => {
    const amount = Number(payoutDraft?.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setError('Enter a payout amount as a positive whole FCFA amount.');
      return;
    }
    perform(async () => {
      await api('/payouts', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: cycle._id,
          memberId: payoutDraft.memberId,
          position: payoutDraft.position,
          amount,
          scheduledDate: payoutDraft.scheduledDate.toISOString(),
        }),
      });
      setPayoutDraft(null);
    }, 'Payout added to the schedule.');
  };

  const confirmPayout = (payout) => {
    setReference('');
    setConfirm({
      title: 'Confirm member receipt?',
      body: `${payout.member?.name || 'Member'} confirmed receipt${payout.recipientConfirmedAt ? ` on ${new Date(payout.recipientConfirmedAt).toLocaleDateString()}` : ''} · ${formatFCFA(payout.amount)}${payout.scheduledDate ? ` · Scheduled ${new Date(payout.scheduledDate).toLocaleDateString()}` : ''}. Add the transfer reference to complete the admin confirmation and unlock the next position.`,
      action: 'Confirm paid',
      needsReference: true,
      run: (disbursementReference) => perform(() => api(`/payouts/${payout._id}/disburse`, {
        method: 'POST',
        body: JSON.stringify({ disbursementReference }),
      }), 'Payout confirmed and recorded as paid.', {
        title: 'Payout confirmed!',
        message: `${payout.member?.name || 'The member'}’s Jangi payout has been confirmed.`,
        amount: payout.amount,
      }),
    });
  };

  const deleteCycle = () => setConfirm({
    title: 'Delete this cycle?',
    body: `${cycle.name} will be permanently removed. Cycles with draws, payments, payouts, or ballots cannot be deleted.`,
    action: 'Delete cycle',
    run: () => perform(async () => {
      await api(`/jangi/cycles/${cycle._id}`, { method: 'DELETE' });
      setSelectedCycleId(null);
      setEditingCycleId(null);
      setCycleName('');
    }, 'Cycle deleted.'),
  });

  const review = (payment, decision) => {
    const approve = decision === 'confirmed';
    setReason('Payment could not be verified.');
    setConfirm({
      title: approve ? 'Approve payment?' : 'Reject payment?',
      body: `${payment.member?.name || 'Member'}: ${formatFCFA(payment.amountPaid)}`,
      action: approve ? 'Approve' : 'Reject', needsReason: !approve,
      run: (text) => perform(() => api(`/contributions/${payment._id}/verify`, {
        method: 'POST',
        body: JSON.stringify(approve ? { decision, note: 'Verified by the Jangi admin.' } : { decision, reason: text }),
      }), approve ? 'Contribution approved.' : 'Contribution rejected.', approve ? {
        title: 'Payment confirmed!',
        message: `${payment.member?.name || 'The member'}’s Jangi contribution was confirmed.`,
        amount: payment.amountPaid,
      } : null),
    });
  };

  const approveAccount = (member) => setConfirm({
    title: 'Approve member account?',
    body: `${member.name} will be able to sign in and use the app.`,
    action: 'Approve account',
    run: () => perform(() => api(`/admin/members/${member._id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ roles: member.roles?.length ? member.roles : ['ordinary_member'] }),
    }), `${member.name} is approved and can now sign in.`),
  });

  const savePaymentPolicy = () => perform(async () => {
    const dueDay = Number(paymentDueDay);
    const fee = Number(dailyLateFee);
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
      throw new Error('Choose a due day from 1 to 31.');
    }
    if (!Number.isSafeInteger(fee) || fee < 0 || fee > 1000000) {
      throw new Error('Enter a daily late fee between 0 and 1,000,000 FCFA.');
    }
    await api('/admin/settings/jangiPaymentPolicy', {
      method: 'PUT',
      body: JSON.stringify({ value: { dueDay, dailyLateFee: fee, graceDays: 0 } }),
    });
  }, 'Monthly payment rules saved.');

  const reviewSavingsDeposit = (transaction, decision) => {
    const approve = decision === 'confirmed';
    setConfirm({
      title: approve ? 'Confirm savings payment?' : 'Reject savings payment?',
      body: `${transaction.member?.name || 'Member'} submitted ${formatFCFA(transaction.amount)}${transaction.reference ? ` · Reference ${transaction.reference}` : ''}. ${approve ? 'Confirm only after verifying that the money arrived.' : 'The amount will not be added to their available balance.'}`,
      action: approve ? 'Confirm payment' : 'Reject payment',
      run: () => perform(() => api(`/savings/transactions/${transaction._id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: approve ? 'Verified by the savings admin.' : 'Payment could not be verified.' }),
      }), approve ? 'Savings payment confirmed and added to the member balance.' : 'Savings payment rejected.', approve ? {
        title: 'Payment confirmed!',
        message: `${transaction.member?.name || 'The member'}’s savings payment was confirmed.`,
        amount: transaction.amount,
      } : null),
    });
  };

  const issueSavingsPayout = (account) => {
    const amount = Number(savingsPayoutAmounts[objectId(account.member)]);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > account.balance) {
      setError('Payout must be a positive whole FCFA amount within this member’s available savings.');
      return;
    }
    setReference('');
    setConfirm({
      title: 'Record savings payout?',
      body: `After sending ${formatFCFA(amount)} to ${account.member.name}, confirm here to deduct it from their available savings balance.`,
      action: 'Confirm payout sent',
      needsReference: true,
      run: (referenceValue) => perform(async () => {
        await api('/savings/payouts', {
          method: 'POST',
          body: JSON.stringify({ memberId: objectId(account.member), amount, reference: referenceValue }),
        });
        setSavingsPayoutAmounts((current) => ({ ...current, [objectId(account.member)]: '' }));
      }, 'Savings payout recorded and balance updated.', {
        title: 'Savings payout confirmed!',
        message: `${account.member.name}’s savings withdrawal has been recorded.`,
        amount,
      }),
    });
  };

  const openDatePicker = () => {
    const value = parseDateInput(startDate);
    const minimumDate = activeCycleEdit ? undefined : startOfToday();
    const maximumDate = activeCycleEdit ? new Date() : undefined;
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({ value, mode: 'date', display: 'calendar', minimumDate, maximumDate, onValueChange: (_e, d) => setStartDate(dateInputValue(d)) });
      return;
    }
    setPendingDate(minimumDate && value < minimumDate ? minimumDate : value);
    setDatePickerVisible(true);
  };

  if (!loading && !isAdmin) {
    return (
      <View style={[s.page, s.centered]}>
        <Ionicons name={error ? 'alert-circle' : 'lock-closed'} size={56} color={colors.accent} />
        <Text style={s.title}>{error ? 'Unable to load' : 'Admin only'}</Text>
        <Text style={s.helper}>{error || 'Jangi settings are available to the administrator only.'}</Text>
        {error ? <Button label="Try again" onPress={load} /> : null}
        <Button label="Go back" variant="outline" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={s.page}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={[s.scrollContent, { paddingBottom: insets.bottom + 32 }]}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <View style={[s.hero, { paddingTop: 12 }]}>
          <Pressable onPress={() => router.back()} style={s.back} accessibilityRole="button" accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={20} color={mode === 'dark' ? colors.text : '#FFFFFF'} />
          </Pressable>
          <Text style={s.eyebrow}>JANGI ADMINISTRATION</Text>
          <Text style={s.title}>Control room</Text>
          <Text style={s.heroDescription}>Manage cycles, member payments, and payout schedules.</Text>
          <View style={s.summaryGrid}>
            {[
              ['Confirmed total', formatFCFA(totalReceived)],
              ['Pending total', formatFCFA(pendingTotal)],
              ['New members', String(pendingAccounts.length)],
            ].map(([label, value]) => (
              <View key={label} style={s.summaryCard}>
                <Text style={s.summaryLabel}>{label}</Text>
                <Text style={s.summaryValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={s.body}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
            {TABS.map((label, i) => (
              <Pressable key={label} onPress={() => setTab(i)} style={[s.tab, tab === i && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === i }}>
                <Text style={[s.tabText, tab === i && { color: mode === 'dark' ? colors.text : '#FFFFFF' }]}>
                  {label}{i === 2 && pending.length ? ` (${pending.length})` : i === 4 && pendingAccounts.length ? ` (${pendingAccounts.length})` : ''}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {loading ? <ActivityIndicator color={colors.accent} size="large" /> : (
            <View style={s.contentStack}>
              {[0, 1, 3].includes(tab) && cycles.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.cycleList}>
                  {cycles.map((c) => (
                    <Pressable
                      key={c._id}
                      onPress={() => { setSelectedCycleId(c._id); setSelectedMemberIds([]); setEditingCycleId(null); setCycleName(''); setPayoutDraft(null); }}
                      style={[s.cycle, c._id === selectedCycleId && s.cycleOn]}
                      accessibilityRole="button"
                      accessibilityLabel={`${c.name}, ${c.status}${c.isCurrent ? ', current cycle' : ''}`}
                      accessibilityState={{ selected: c._id === selectedCycleId }}
                    >
                      <View style={s.cycleHeading}>
                        <Text style={s.status}>{c.status}</Text>
                        {c.isCurrent && <Text style={s.currentBadge}>CURRENT</Text>}
                      </View>
                      <Text style={s.cycleName} numberOfLines={2}>{c.name}</Text>
                      <Text style={s.cycleDates}>{new Date(c.startDate).toLocaleDateString()} – {new Date(c.endDate).toLocaleDateString()}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}

              {tab === 0 && (
                <>
                  {cycle ? (
                    <View style={s.card}>
                      <Text style={s.section}>Cycle progress</Text>
                      <Text style={s.helper}>
                        {cycle.isCurrent ? 'This is the Jangi currently shown to all members.' : 'This cycle is not currently shown to members.'}
                      </Text>
                      <Button
                        label={cycle.isCurrent ? 'Current Jangi for members' : 'Set as current Jangi'}
                        variant={cycle.isCurrent ? 'outline' : undefined}
                        disabled={busy || cycle.isCurrent || !['planned', 'active'].includes(cycle.status)}
                        onPress={selectCurrent}
                      />
                      {['planned', 'active'].includes(cycle.status) && (
                        <View style={s.actions}>
                          <View style={s.flex}><Button label="Edit cycle" variant="outline" disabled={busy} onPress={beginCycleEdit} /></View>
                          <View style={s.flex}><Button label="Delete cycle" variant="danger" disabled={busy} onPress={deleteCycle} /></View>
                        </View>
                      )}
                      <View style={s.steps}>
                        {STEPS.map((label, i) => (
                          <View key={label} style={s.step}>
                            <View style={[s.bar, i < step && s.barDone, i === step && s.barNow]} />
                            <Text style={[s.stepText, i <= step && s.stepTextActive]}>{label}</Text>
                          </View>
                        ))}
                      </View>
                      {step === 2 && <Text style={s.helper}>Roster locked. Activate this cycle on or after its start date; member draws open after activation.</Text>}
                      {step === 3 && <Text style={s.helper}>Member draws: {draws} of {participants.length}</Text>}
                      {cycle.isCurrent && cycle.status === 'active' && cycle.rosterLockedAt
                        && cycle.drawRulesVersion < 2 && draws > 0 && (
                          <>
                            <Text style={s.helper}>Existing positions must be reset once before members can use their two chances.</Text>
                            <Button label="Reset existing draw positions" variant="danger" disabled={busy} onPress={resetDraws} />
                          </>
                        )}
                      {step === 1 && <Button label="Manage roster" variant="outline" onPress={() => setTab(1)} />}
                      {cycle.rosterLockedAt && cycle.status === 'planned' && (
                        <Button label={tooEarly ? 'Activation opens on start date' : 'Activate cycle'}
                          disabled={busy || tooEarly} onPress={activate} />
                      )}
                    </View>
                  ) : <Text style={s.helper}>No cycles yet. Schedule your first one below.</Text>}

                  {cycle && (
                    <View style={s.card}>
                      <Text style={s.section}>Cycle funds</Text>
                      <Text style={s.helper}>Verified contributions and recorded payouts for {cycle.name}.</Text>
                      <View style={s.financialGrid}>
                        <View style={s.financialMetric}>
                          <Text style={s.financialLabel}>RECEIVED</Text>
                          <Text style={s.financialValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(confirmedPaid)}</Text>
                          <Text style={s.helper}>Confirmed contributions</Text>
                        </View>
                        <View style={s.financialMetric}>
                          <Text style={s.financialLabel}>AWAITING REVIEW</Text>
                          <Text style={s.financialValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(awaitingReview)}</Text>
                          <Text style={s.helper}>Not counted as received</Text>
                        </View>
                        <View style={s.financialMetric}>
                          <Text style={s.financialLabel}>PAID OUT</Text>
                          <Text style={s.financialValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(paidOutTotal)}</Text>
                          <Text style={s.helper}>Admin-confirmed payouts</Text>
                        </View>
                        <View style={s.financialMetric}>
                          <Text style={s.financialLabel}>REMAINING</Text>
                          <Text style={s.financialValue} numberOfLines={1} adjustsFontSizeToFit>{formatFCFA(contributionBalance)}</Text>
                          <Text style={s.helper}>Received minus paid out</Text>
                        </View>
                      </View>
                    </View>
                  )}

                  {cycle && (
                    <View style={s.card}>
                      <Text style={s.section}>Contribution history</Text>
                      <Text style={s.helper}>{cycle.name} · {cyclePayments.length} scheduled installment(s) and payment record(s)</Text>
                      <View style={s.paymentTotals}>
                        <Text style={s.helper}>Confirmed total: <Text style={s.name}>{formatFCFA(confirmedPaid)}</Text></Text>
                        <Text style={s.helper}>Awaiting review: <Text style={s.name}>{formatFCFA(awaitingReview)}</Text></Text>
                        <Text style={s.helper}>Rejected total: <Text style={s.name}>{formatFCFA(rejectedTotal)}</Text></Text>
                      </View>
                      {cyclePayments.length ? [...cyclePayments]
                        .sort((a, b) => new Date(b.paymentDate || b.createdAt).getTime() - new Date(a.paymentDate || a.createdAt).getTime())
                        .map((payment) => {
                          const paymentDate = payment.paymentDate || payment.createdAt;
                          const statusColor = payment.status === 'confirmed' ? colors.success : payment.status === 'rejected' ? colors.danger : colors.accent;
                          return (
                            <View key={payment._id} style={s.paymentRecord}>
                              <View style={s.row}>
                                <Avatar name={payment.member?.name} />
                                <View style={s.flex}>
                                  <Text style={s.name}>{payment.member?.name || 'Member'}</Text>
                                  {payment.member?.email ? <Text style={s.helper}>{payment.member.email}</Text> : null}
                                  <Text style={s.helper}>
                                    {new Date(payment.month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                                    {' · '}Payment date {paymentDate ? new Date(paymentDate).toLocaleString() : 'not recorded'}
                                  </Text>
                                </View>
                                <Text style={[s.paymentStatus, { color: statusColor }]}>{payment.status}</Text>
                              </View>
                              <Text style={s.paymentAmount}>{formatFCFA(payment.amountPaid)}</Text>
                              <Text style={s.helper}>
                                Expected: {formatFCFA(Number(payment.expectedAmount) || 0)}
                                {' · '}Difference: {formatFCFA((Number(payment.amountPaid) || 0) - (Number(payment.expectedAmount) || 0))}
                              </Text>
                              <Text style={s.helper}>
                                Due {payment.dueDate ? new Date(payment.dueDate).toLocaleDateString() : 'date not set'}
                                {' · '}Late fee {formatFCFA(Number(payment.lateFeeAmount) || 0)}
                                {' · '}Paid {formatFCFA(Number(payment.lateFeePaid) || 0)}
                              </Text>
                              <Text style={s.helper} selectable>Reference: {payment.paymentReference || 'Not provided'}</Text>
                              {payment.evidenceUrl ? <Text style={s.helper} selectable>Evidence: {payment.evidenceUrl}</Text> : null}
                              {payment.recordedBy?.name ? <Text style={s.helper}>Recorded by {payment.recordedBy.name}</Text> : null}
                              {payment.verifiedBy ? (
                                <Text style={s.helper}>
                                  Reviewed by {payment.verifiedBy.name || 'Admin'}
                                  {payment.verifiedAt ? ` · ${new Date(payment.verifiedAt).toLocaleString()}` : ''}
                                </Text>
                              ) : null}
                              {payment.adminNote ? <Text style={s.helper}>Admin note: {payment.adminNote}</Text> : null}
                              {payment.rejectionReason ? <Text style={[s.helper, { color: colors.danger }]}>Rejection reason: {payment.rejectionReason}</Text> : null}
                            </View>
                          );
                        }) : <Text style={s.helper}>No contribution payments have been submitted for this cycle.</Text>}
                      {participantsWithoutPayments.length > 0 && (
                        <>
                          <Text style={s.name}>No payment record yet</Text>
                          {participantsWithoutPayments.map((member) => (
                            <Text key={objectId(member)} style={s.helper}>{member.name || 'Member'}</Text>
                          ))}
                        </>
                      )}
                    </View>
                  )}

                  <View style={s.card}>
                    <Text style={s.section}>{editingCycle ? 'Edit cycle' : 'Schedule a cycle'}</Text>
                    <TextInput value={cycleName} onChangeText={setCycleName} placeholder={editingCycle ? 'Cycle name' : 'Cycle name, e.g. January 2027 Jangi'} placeholderTextColor={colors.muted} accessibilityLabel="Cycle name" style={s.input} />
                    {Platform.OS === 'web' ? (
                      <WebDateInput
                        value={startDate}
                        min={cycleDateMin}
                        max={cycleDateMax}
                        disabled={busy || (editingCycle && cycleHasActivity)}
                        accessibilityLabel="Cycle start date"
                        colors={colors}
                        onChange={setStartDate}
                      />
                    ) : (
                      <Pressable onPress={openDatePicker} disabled={busy || (editingCycle && cycleHasActivity)} style={[s.input, s.between, editingCycle && cycleHasActivity && s.disabled]} accessibilityRole="button" accessibilityLabel={`Start date, ${startDate}`}>
                        <Text style={s.name}>Starts {startDate}</Text>
                        <Ionicons name="calendar-outline" size={20} color={colors.accent} />
                      </Pressable>
                    )}
                    <Text style={s.helper}>
                      {editingCycle && cycleHasActivity
                        ? 'This cycle has draws or payments. You can rename it, but its dates are locked.'
                        : editingCycle && cycle.status === 'active'
                          ? 'The cycle remains six months, and its dates must continue to include today.'
                          : 'Each cycle runs for six calendar months. Existing payout intervals remain unchanged.'}
                    </Text>
                    <Button
                      label={busy ? 'Please wait…' : editingCycle ? 'Save cycle changes' : 'Schedule six-month cycle'}
                      disabled={busy}
                      onPress={editingCycle ? saveCycleEdit : createCycle}
                    />
                    {editingCycle && <Button label="Cancel edit" variant="outline" disabled={busy} onPress={cancelCycleEdit} />}
                  </View>
                </>
              )}

              {tab === 1 && (cycle ? (
                <View style={s.card}>
                  <Text style={s.section}>{cycle.rosterLockedAt ? 'Roster locked' : 'Ready-to-pay members'}</Text>
                  {!cycle.rosterLockedAt && (
                    <>
                      {available.length > 0 && (
                        <>
                          <TextInput value={search} onChangeText={setSearch} placeholder="Search name or email" placeholderTextColor={colors.muted} autoCapitalize="none" accessibilityLabel="Search members" style={s.input} />
                          <Pressable onPress={() => {
                            const ids = shown.map(objectId);
                            setSelectedMemberIds((cur) => (allShownSelected ? cur.filter((id) => !ids.includes(id)) : [...new Set([...cur, ...ids])]));
                          }}>
                            <Text style={s.link}>{allShownSelected ? 'Clear these' : `Select all shown (${shown.length})`}</Text>
                          </Pressable>
                        </>
                      )}
                      {shown.map((m) => {
                        const id = objectId(m);
                        const on = selectedMemberIds.includes(id);
                        return (
                          <Pressable key={id} style={s.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                            onPress={() => setSelectedMemberIds((cur) => (on ? cur.filter((x) => x !== id) : [...cur, id]))}>
                            <Avatar name={m.name} />
                            <View style={s.flex}>
                              <Text style={s.name}>{m.name}</Text>
                              <Text style={s.helper}>{m.plan?.name || 'Jangi plan'} · {m.email}</Text>
                            </View>
                            <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={on ? colors.accent : colors.muted} />
                          </Pressable>
                        );
                      })}
                      {!shown.length && <Text style={s.helper}>{available.length ? 'No member matches your search.' : members.length ? 'All eligible members are on this roster.' : 'No approved members with a Jangi plan yet.'}</Text>}
                      {cycle.status === 'planned' && (
                        <>
                          <Button label={`Add selected members (${selectedMemberIds.length})`} variant="outline" disabled={busy || !selectedMemberIds.length} onPress={addMembers} />
                          <Button label="Lock roster before activation" disabled={busy || !participants.length} onPress={lockRoster} />
                        </>
                      )}
                    </>
                  )}
                  <Text style={s.helper}>On this roster: {participants.length}</Text>
                  {participants.map((m) => (
                    <View key={objectId(m)} style={s.row}>
                      <Avatar name={m.name} />
                      <Text style={s.name}>{m.name || 'Member'}</Text>
                    </View>
                  ))}
                </View>
              ) : <Text style={s.helper}>Schedule a cycle first.</Text>)}

              {tab === 2 && (pending.length ? pending.map((p) => (
                <View key={p._id} style={s.card}>
                  <View style={s.row}>
                    <Avatar name={p.member?.name} />
                    <View style={s.flex}>
                      <Text style={s.name}>{p.member?.name || 'Member'}</Text>
                      <Text style={s.helper}>{p.cycle?.name || 'Jangi cycle'}</Text>
                    </View>
                  </View>
                  <Text style={s.amount}>{formatFCFA(p.amountPaid)}</Text>
                  <Text style={s.helper}>
                    Monthly amount {formatFCFA(p.expectedAmount || 0)}
                    {' · '}Late fee {formatFCFA(p.lateFeeAmount || 0)}
                    {' · '}Fee included {formatFCFA(p.lateFeePaid || 0)}
                  </Text>
                  <Text style={s.helper} selectable>Reference: {p.paymentReference || 'Not provided'}</Text>
                  <View style={s.actions}>
                    <View style={s.flex}><Button label="Approve" disabled={busy} onPress={() => review(p, 'confirmed')} /></View>
                    <View style={s.flex}><Button label="Reject" variant="danger" disabled={busy} onPress={() => review(p, 'rejected')} /></View>
                  </View>
                </View>
              )) : <Text style={s.helper}>All caught up. No payments are waiting for review.</Text>)}

              {tab === 3 && (cycle ? (
                <View style={s.card}>
                  <Text style={s.section}>Payout schedule</Text>
                  <Text style={s.helper}>Schedule each member’s amount and date individually in draw-position order. The member must confirm receipt before you can confirm the payout; the next position unlocks after your confirmation.</Text>
                  <Text style={s.helper}>Confirmed contributions in this cycle: {formatFCFA(confirmedPaid)}</Text>
                  {!payoutOrder.length && <Text style={s.helper}>No draw positions have been assigned for this cycle yet.</Text>}
                  {payoutOrder.length > 0 && nextPayoutPosition === null && <Text style={s.helper}>All payout positions have been confirmed as paid.</Text>}
                  {payoutOrder.map((draw) => {
                    const memberId = objectId(draw.member);
                    const payout = cyclePayouts.find((item) => objectId(item.member) === memberId);
                    const drawFinal = (cycle.drawRulesVersion || 1) < 2 || Boolean(draw.finalized) || (draw.attempts || 1) >= 2;
                    const draftIsOpen = payoutDraft?.memberId === memberId;
                    const isNextPayout = draw.position === nextPayoutPosition;
                    const payoutIsDue = Boolean(payout?.scheduledDate) && new Date(payout.scheduledDate).getTime() <= Date.now();
                    return (
                      <View key={`${draw.position}-${memberId}`} style={s.paymentRecord}>
                        <View style={s.row}>
                          <View style={s.positionBadge}><Text style={s.positionText}>{draw.position}</Text></View>
                          <View style={s.flex}>
                            <Text style={s.name}>{draw.member?.name || 'Member'}</Text>
                            <Text style={s.helper}>Payout position {draw.position}</Text>
                          </View>
                          {payout ? <Text style={[s.paymentStatus, { color: payout.status === 'disbursed' ? colors.success : colors.accent }]}>{payout.status}</Text> : null}
                        </View>
                        {payout ? (
                          <>
                            <Text style={s.paymentAmount}>{formatFCFA(payout.amount)}</Text>
                            <Text style={s.helper}>Scheduled: {payout.scheduledDate ? new Date(payout.scheduledDate).toLocaleDateString() : 'Not set'}</Text>
                            {payout.status === 'disbursed' ? (
                              <>
                                {payout.recipientConfirmedAt ? <Text style={s.helper}>Member confirmed receipt {new Date(payout.recipientConfirmedAt).toLocaleString()}</Text> : null}
                                <Text style={s.helper}>Paid {payout.disbursedAt ? new Date(payout.disbursedAt).toLocaleString() : ''}{payout.disbursedBy?.name ? ` · confirmed by ${payout.disbursedBy.name}` : ''}</Text>
                                <Text style={s.helper} selectable>Reference: {payout.disbursementReference || 'Not provided'}</Text>
                              </>
                            ) : (
                              <>
                                {payout.recipientConfirmedAt
                                  ? <Text style={s.helper}>Member confirmed receipt {new Date(payout.recipientConfirmedAt).toLocaleString()}{payout.recipientConfirmedBy?.name ? ` · ${payout.recipientConfirmedBy.name}` : ''}</Text>
                                  : <Text style={s.helper}>Waiting for the member to confirm they received the funds.</Text>}
                                {payout.disbursementReference ? <Text style={s.helper} selectable>Reference: {payout.disbursementReference}</Text> : null}
                                <Button
                                  label={!isNextPayout
                                    ? `Complete position ${nextPayoutPosition} first`
                                    : !payout.scheduledDate
                                      ? 'Waiting for admin to schedule payout'
                                    : !payout.recipientConfirmedAt
                                      ? 'Waiting for member confirmation'
                                      : payoutIsDue ? 'Confirm member was paid' : `Available ${new Date(payout.scheduledDate).toLocaleDateString()}`}
                                  disabled={busy || !payoutIsDue || !isNextPayout || !payout.recipientConfirmedAt}
                                  onPress={() => confirmPayout(payout)}
                                />
                              </>
                            )}
                          </>
                        ) : draftIsOpen ? (
                          <>
                            <TextInput
                              value={payoutDraft.amount}
                              onChangeText={(amount) => setPayoutDraft((current) => current && ({ ...current, amount }))}
                              placeholder="Payout amount in FCFA"
                              placeholderTextColor={colors.muted}
                              keyboardType="number-pad"
                              accessibilityLabel={`Payout amount for ${draw.member?.name || 'member'}`}
                              style={s.input}
                            />
                            {Platform.OS === 'web' ? (
                              <WebDateInput
                                value={dateInputValue(payoutDraft.scheduledDate)}
                                min={dateInputValue(startOfToday())}
                                accessibilityLabel={`Payout date for ${draw.member?.name || 'member'}`}
                                colors={colors}
                                onChange={(value) => {
                                  if (value) setPayoutDraft((current) => current && ({ ...current, scheduledDate: parseDateInput(value) }));
                                }}
                              />
                            ) : (
                              <Pressable onPress={openPayoutDatePicker} style={[s.input, s.between]} accessibilityRole="button">
                                <Text style={s.name}>Scheduled {payoutDraft.scheduledDate.toLocaleDateString()}</Text>
                                <Ionicons name="calendar-outline" size={20} color={colors.accent} />
                              </Pressable>
                            )}
                            <View style={s.actions}>
                              <View style={s.flex}><Button label="Save payout" disabled={busy} onPress={savePayoutSchedule} /></View>
                              <View style={s.flex}><Button label="Cancel" variant="outline" disabled={busy} onPress={() => setPayoutDraft(null)} /></View>
                            </View>
                          </>
                        ) : (
                          <>
                            {!drawFinal
                              ? <Text style={s.helper}>Waiting for this member to keep or reroll their position.</Text>
                              : !isNextPayout && nextPayoutPosition
                                ? <Text style={s.helper}>Position {nextPayoutPosition} must be completed before this payout is unlocked.</Text>
                                : null}
                            <Button
                              label={!isNextPayout && nextPayoutPosition
                                ? `Complete position ${nextPayoutPosition} first`
                                : 'Set payout amount and date'}
                              variant="outline"
                              disabled={busy || !drawFinal || !isNextPayout || !['active', 'completed'].includes(cycle.status) || Boolean(payoutDraft)}
                              onPress={() => setPayoutDraft({
                                memberId,
                                position: draw.position,
                                amount: '',
                                scheduledDate: startOfToday(),
                              })}
                            />
                          </>
                        )}
                      </View>
                    );
                  })}
                  {participants.filter((member) => !payoutOrder.some((draw) => objectId(draw.member) === objectId(member))).length > 0 && (
                    <Text style={s.helper}>
                      Still waiting for a draw: {participants
                        .filter((member) => !payoutOrder.some((draw) => objectId(draw.member) === objectId(member)))
                        .map((member) => member.name || 'Member')
                        .join(', ')}
                    </Text>
                  )}
                </View>
              ) : <Text style={s.helper}>Select a cycle to manage its payout schedule.</Text>)}

              {tab === 4 && (pendingAccounts.length ? pendingAccounts.map((member) => (
                <View key={member._id} style={s.card}>
                  <View style={s.row}>
                    <Avatar name={member.name} />
                    <View style={s.flex}>
                      <Text style={s.name}>{member.name}</Text>
                      <Text style={s.helper}>{member.email}</Text>
                    </View>
                  </View>
                  {member.phone ? <Text style={s.helper}>Phone: {member.phone}</Text> : null}
                  <Text style={s.helper}>Requested {new Date(member.createdAt).toLocaleDateString()}</Text>
                  <Button label="Approve account" disabled={busy} onPress={() => approveAccount(member)} />
                </View>
              )) : <Text style={s.helper}>No member accounts are waiting for approval.</Text>)}

              {tab === 5 && (
                <View style={s.card}>
                  <Text style={s.section}>Monthly payment rules</Text>
                  <Text style={s.helper}>
                    The monthly contribution is due on the selected calendar day. In shorter months, the due date moves to that month’s last day. A late fee starts the day after the due date and does not increase while a submitted payment is awaiting review.
                  </Text>
                  <TextInput
                    value={paymentDueDay}
                    onChangeText={(value) => setPaymentDueDay(value.replace(/\D/g, ''))}
                    placeholder="30"
                    placeholderTextColor={colors.muted}
                    keyboardType="number-pad"
                    accessibilityLabel="Monthly payment due day"
                    style={s.input}
                  />
                  <Text style={s.helper}>Due day of each month (1–31)</Text>
                  <TextInput
                    value={dailyLateFee}
                    onChangeText={(value) => setDailyLateFee(value.replace(/\D/g, ''))}
                    placeholder="500"
                    placeholderTextColor={colors.muted}
                    keyboardType="number-pad"
                    accessibilityLabel="Daily late fee in FCFA"
                    style={s.input}
                  />
                  <Text style={s.helper}>Late fee charged per late calendar day, in FCFA</Text>
                  <Button label="Save payment rules" disabled={busy} onPress={savePaymentPolicy} />
                </View>
              )}

              {tab === 6 && (
                <View style={s.contentStack}>
                  <View style={s.card}>
                    <Text style={s.section}>Savings payment approvals</Text>
                    <Text style={s.helper}>Member-submitted savings do not change balances until verified here.</Text>
                    {savingsAdminData.pendingDeposits.length ? savingsAdminData.pendingDeposits.map((transaction) => (
                      <View key={transaction._id} style={s.paymentRecord}>
                        <View style={s.between}>
                          <Text style={s.name}>{transaction.member?.name || 'Member'}</Text>
                          <Text style={s.paymentAmount}>{formatFCFA(transaction.amount)}</Text>
                        </View>
                        <Text style={s.helper}>{transaction.member?.email || ''} · Submitted {new Date(transaction.createdAt).toLocaleString()}</Text>
                        {transaction.reference ? <Text style={s.helper}>Reference: {transaction.reference}</Text> : null}
                        {transaction.note ? <Text style={s.helper}>{transaction.note}</Text> : null}
                        {transaction.evidenceUrl ? <Text style={s.helper}>Evidence: {transaction.evidenceUrl}</Text> : null}
                        <View style={s.actions}>
                          <Button label="Confirm received" disabled={busy} onPress={() => reviewSavingsDeposit(transaction, 'confirmed')} />
                          <Button label="Reject" variant="danger" disabled={busy} onPress={() => reviewSavingsDeposit(transaction, 'rejected')} />
                        </View>
                      </View>
                    )) : <Text style={s.helper}>No savings payments are waiting for confirmation.</Text>}
                  </View>

                  <View style={s.card}>
                    <Text style={s.section}>Savings by member</Text>
                    <Text style={s.helper}>Payouts are limited to the member’s available balance. Record a payout after sending the transfer.</Text>
                    {savingsAdminData.accounts.length ? savingsAdminData.accounts.map((account) => (
                      <View key={objectId(account.member)} style={s.paymentRecord}>
                        <View style={s.row}>
                          <Avatar name={account.member.name} />
                          <View style={s.flex}>
                            <Text style={s.name}>{account.member.name}</Text>
                            <Text style={s.helper}>{account.member.email}</Text>
                          </View>
                        </View>
                        <View style={s.financialGrid}>
                          <View style={s.financialMetric}>
                            <Text style={s.financialLabel}>AVAILABLE SAVINGS</Text>
                            <Text style={s.financialValue}>{formatFCFA(account.balance)}</Text>
                          </View>
                          <View style={s.financialMetric}>
                            <Text style={s.financialLabel}>CONFIRMED DEPOSITS</Text>
                            <Text style={s.financialValue}>{formatFCFA(account.totalDeposits)}</Text>
                          </View>
                          <View style={s.financialMetric}>
                            <Text style={s.financialLabel}>PAID OUT</Text>
                            <Text style={s.financialValue}>{formatFCFA(account.totalWithdrawals)}</Text>
                          </View>
                        </View>
                        <TextInput
                          value={savingsPayoutAmounts[objectId(account.member)] || ''}
                          onChangeText={(value) => setSavingsPayoutAmounts((current) => ({ ...current, [objectId(account.member)]: value.replace(/\D/g, '') }))}
                          placeholder="Savings payout amount (FCFA)"
                          placeholderTextColor={colors.muted}
                          keyboardType="number-pad"
                          accessibilityLabel={`Savings payout amount for ${account.member.name}`}
                          style={s.input}
                        />
                        <Button
                          label="Record payout sent"
                          disabled={busy || !Number(savingsPayoutAmounts[objectId(account.member)]) || Number(savingsPayoutAmounts[objectId(account.member)]) > account.balance}
                          onPress={() => issueSavingsPayout(account)}
                        />
                      </View>
                    )) : <Text style={s.helper}>No approved members found.</Text>}
                  </View>

                  <View style={s.card}>
                    <Text style={s.section}>Recent savings activity</Text>
                    {savingsAdminData.recentTransactions?.length ? savingsAdminData.recentTransactions.map((transaction) => (
                      <View key={transaction._id} style={s.paymentRecord}>
                        <View style={s.between}>
                          <Text style={s.name}>{transaction.member?.name || 'Member'} · {transaction.type}</Text>
                          <Text style={s.paymentAmount}>{formatFCFA(transaction.amount)}</Text>
                        </View>
                        <Text style={s.helper}>{transaction.status} · {new Date(transaction.createdAt).toLocaleString()}</Text>
                        {transaction.reference ? <Text style={s.helper}>Reference: {transaction.reference}</Text> : null}
                        {transaction.recordedBy?.name ? <Text style={s.helper}>Recorded by {transaction.recordedBy.name}</Text> : null}
                      </View>
                    )) : <Text style={s.helper}>No savings activity recorded.</Text>}
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      {error || notice ? (
        <Pressable onPress={() => { setError(''); setNotice(''); }} style={[s.toast, { bottom: insets.bottom + 16, borderColor: error ? colors.danger : colors.success }]} accessibilityRole="alert">
          <Ionicons name={error ? 'alert-circle' : 'checkmark-circle'} size={24} color={error ? colors.danger : colors.success} />
          <Text style={[s.name, s.flex]}>{error || notice}</Text>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      ) : null}

      <Modal visible={Boolean(confirm)} transparent animationType="fade" onRequestClose={() => setConfirm(null)}>
        <KeyboardAvoidingView behavior="padding" style={s.overlay}>
          <View style={s.sheet}>
            <Text style={s.section}>{confirm?.title}</Text>
            <Text style={s.helper}>{confirm?.body}</Text>
            {confirm?.needsReason && <TextInput value={reason} onChangeText={setReason} multiline accessibilityLabel="Reason for rejection" style={s.input} />}
            {confirm?.needsReference && (
              <TextInput
                value={reference}
                onChangeText={setReference}
                placeholder="Transfer or receipt reference"
                placeholderTextColor={colors.muted}
                accessibilityLabel="Disbursement reference"
                style={s.input}
              />
            )}
            <Button
              label={confirm?.action}
              disabled={busy || (confirm?.needsReason && !reason.trim()) || (confirm?.needsReference && !reference.trim())}
              onPress={() => {
                const { run } = confirm;
                const input = confirm?.needsReference ? reference.trim() : reason.trim();
                setConfirm(null);
                run(input);
              }}
            />
            <Button label="Cancel" variant="outline" onPress={() => setConfirm(null)} />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {Platform.OS === 'ios' && (
        <Modal visible={datePickerVisible} transparent animationType="fade" onRequestClose={() => setDatePickerVisible(false)}>
          <View style={s.overlay}>
            <View style={s.sheet}>
              <Text style={s.section}>Choose start date</Text>
              <DateTimePicker
                value={pendingDate}
                mode="date"
                display="spinner"
                themeVariant={mode}
                minimumDate={editingCycle && cycle.status === 'active' ? undefined : startOfToday()}
                maximumDate={editingCycle && cycle.status === 'active' ? new Date() : undefined}
                onValueChange={(_e, d) => setPendingDate(d)}
              />
              <Button label="Use date" onPress={() => { setStartDate(dateInputValue(pendingDate)); setDatePickerVisible(false); }} />
              <Button label="Cancel" variant="outline" onPress={() => setDatePickerVisible(false)} />
            </View>
          </View>
        </Modal>
      )}

      {Platform.OS === 'ios' && (
        <Modal visible={payoutDatePickerVisible} transparent animationType="fade" onRequestClose={() => setPayoutDatePickerVisible(false)}>
          <View style={s.overlay}>
            <View style={s.sheet}>
              <Text style={s.section}>Choose payout date</Text>
              <DateTimePicker
                value={payoutPendingDate}
                mode="date"
                display="spinner"
                themeVariant={mode}
                minimumDate={startOfToday()}
                onValueChange={(_event, date) => {
                  if (date) setPayoutPendingDate(date);
                }}
              />
              <Button label="Use date" onPress={() => {
                setPayoutDraft((current) => current && ({ ...current, scheduledDate: payoutPendingDate }));
                setPayoutDatePickerVisible(false);
              }} />
              <Button label="Cancel" variant="outline" onPress={() => setPayoutDatePickerVisible(false)} />
            </View>
          </View>
        </Modal>
      )}
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors, mode = 'dark') => {
  const NIGHT = colors.background;
  const WINE = colors.burgundy;
  const GOLD = colors.accent;
  const LIGHT = colors.text;
  const SOFT = colors.muted;
  const RED = colors.danger;
  const GREEN = colors.success;
  const SURFACE = colors.surface;
  const BORDER = colors.border;
  const PALE = mode === 'dark' ? '#281A2C' : '#F5EFF0';

  return StyleSheet.create({
  page: { flex: 1, backgroundColor: NIGHT },
  flex: { flex: 1 },
  centered: { justifyContent: 'center', alignItems: 'stretch', padding: 24, gap: 16 },
  scrollContent: { gap: 16 },
  hero: { paddingHorizontal: 20, paddingBottom: 20, gap: 8, backgroundColor: SURFACE, borderBottomWidth: 1, borderBottomColor: BORDER },
  back: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: WINE, marginBottom: 8 },
  eyebrow: { color: GOLD, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: LIGHT, fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  heroDescription: { color: SOFT, fontSize: 14, lineHeight: 20 },
  summaryGrid: { flexDirection: 'row', gap: 8, marginTop: 12 },
  summaryCard: { flex: 1, minWidth: 0, minHeight: 74, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 12, borderRadius: 12, backgroundColor: PALE, borderWidth: 1, borderColor: BORDER },
  summaryLabel: { color: SOFT, fontSize: 11, fontWeight: '700' },
  summaryValue: { color: GOLD, fontSize: 18, fontWeight: '800', marginTop: 4 },
  financialGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  financialMetric: { flexGrow: 1, flexBasis: '47%', minWidth: 120, gap: 4, padding: 12, borderRadius: 12, backgroundColor: PALE, borderWidth: 1, borderColor: BORDER },
  financialLabel: { color: SOFT, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  financialValue: { color: GOLD, fontSize: 17, fontWeight: '800' },
  body: { paddingHorizontal: 18, gap: 14 },
  contentStack: { gap: 14 },
  tabs: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  tab: { minHeight: 42, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER },
  tabOn: { backgroundColor: WINE, borderColor: WINE },
  tabText: { color: SOFT, fontWeight: '700', fontSize: 13 },
  cycleList: { gap: 10, paddingRight: 18, paddingVertical: 2 },
  cycle: { width: 220, minHeight: 110, padding: 14, gap: 8, borderRadius: 14, backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER },
  cycleOn: { backgroundColor: PALE, borderColor: GOLD },
  cycleHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  currentBadge: { color: GREEN, fontSize: 10, fontWeight: '800' },
  status: { color: GOLD, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  cycleName: { color: LIGHT, fontSize: 15, fontWeight: '800', lineHeight: 20 },
  cycleDates: { color: SOFT, fontSize: 12 },
  card: { padding: 16, borderRadius: 16, gap: 12, backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER, shadowColor: '#000000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  section: { color: LIGHT, fontSize: 18, fontWeight: '800' },
  steps: { flexDirection: 'row', gap: 8 },
  step: { flex: 1, gap: 6 },
  bar: { height: 5, borderRadius: 3, backgroundColor: BORDER },
  barDone: { backgroundColor: GREEN },
  barNow: { backgroundColor: GOLD },
  stepText: { color: SOFT, fontSize: 10, fontWeight: '600' },
  stepTextActive: { color: LIGHT },
  input: { color: LIGHT, minHeight: 48, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  helper: { color: SOFT, fontSize: 13, lineHeight: 19 },
  name: { color: LIGHT, fontSize: 14, fontWeight: '700' },
  link: { color: GOLD, fontWeight: '800', paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  paymentRecord: { paddingTop: 12, marginTop: 4, gap: 8, borderTopWidth: 1, borderTopColor: BORDER },
  paymentTotals: { gap: 6, paddingVertical: 8 },
  paymentStatus: { color: LIGHT, backgroundColor: PALE, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: 'hidden', fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
  paymentAmount: { color: GOLD, fontSize: 20, fontWeight: '800' },
  positionBadge: { width: 36, height: 36, borderRadius: 18, backgroundColor: PALE, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BORDER },
  positionText: { color: GOLD, fontWeight: '800', fontSize: 16 },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: PALE, borderWidth: 1, borderColor: BORDER, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: GOLD, fontWeight: '800', fontSize: 12 },
  amount: { color: GOLD, fontSize: 26, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 8 },
  button: { minHeight: 46, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1 },
  primaryButton: { backgroundColor: WINE, borderColor: WINE },
  outlineButton: { backgroundColor: SURFACE, borderColor: GOLD },
  dangerButton: { backgroundColor: '#341B20', borderColor: '#70414A' },
  buttonText: { color: LIGHT, fontWeight: '700', fontSize: 14, textAlign: 'center' },
  outlineButtonText: { color: GOLD },
  dangerButtonText: { color: RED },
  disabled: { opacity: 0.48 },
  pressed: { opacity: 0.82 },
  toast: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, backgroundColor: SURFACE, elevation: 4 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { padding: 22, paddingBottom: 32, gap: 12, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER },
  });
};
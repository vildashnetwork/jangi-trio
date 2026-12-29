export async function getCurrentJangiCycle({ settings, cycles }) {
  const selection = await settings.findOne({ key: 'currentJangiCycleId' });
  if (selection?.value) {
    const selectedCycle = await cycles.findById(selection.value);
    if (selectedCycle && ['planned', 'active'].includes(selectedCycle.status)) return selectedCycle;
  }

  return cycles.findOne({ status: 'active' }).sort({ startDate: -1 });
}

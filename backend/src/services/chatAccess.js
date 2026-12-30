export function isChatAdmin(user) {
  return user.permissions?.includes('*') || user.roles?.includes('president_admin');
}

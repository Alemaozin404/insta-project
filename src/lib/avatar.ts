export type AvatarPreset = { id: string; emoji: string; from: string; to: string; label: string };

/** Avatares prontos do perfil. O id é salvo em profiles.avatar. */
export const AVATARS: AvatarPreset[] = [
  { id: "folha", emoji: "🌿", from: "#5a6b4f", to: "#2f3b2a", label: "Folha" },
  { id: "sol", emoji: "☀️", from: "#e8a33d", to: "#b5562a", label: "Sol" },
  { id: "lua", emoji: "🌙", from: "#5b6c9c", to: "#252c4a", label: "Lua" },
  { id: "estrela", emoji: "⭐", from: "#a9873a", to: "#4a3a12", label: "Estrela" },
  { id: "fogo", emoji: "🔥", from: "#d9573f", to: "#7a2318", label: "Fogo" },
  { id: "onda", emoji: "🌊", from: "#3d8b9c", to: "#1c3f52", label: "Onda" },
  { id: "coracao", emoji: "💜", from: "#8c4fd1", to: "#3a1d63", label: "Coração" },
  { id: "raio", emoji: "⚡", from: "#c9a52e", to: "#4c3c0c", label: "Raio" },
];

export function avatarPreset(id: string | null | undefined): AvatarPreset | null {
  return AVATARS.find((item) => item.id === id) ?? null;
}

export function displayName(user: { name: string; nickname?: string | null }): string {
  return user.nickname?.trim() || user.name;
}

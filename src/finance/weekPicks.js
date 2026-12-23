// weekPicks.js — Las opciones de la Semana de Casa (compartidas por el motor, el clasificador y la UI)

/** Lo único que se elige a mano en Semana: compras para mí en el trabajo y compras en la casa. */
export const WEEK_PICKS = [
  { id: "trabajo_bebida", place: "trabajo", emoji: "🥤", label: "Bebidas" },
  { id: "trabajo_comida", place: "trabajo", emoji: "🍛", label: "Comida" },
  { id: "trabajo_otro",   place: "trabajo", emoji: "📦", label: "Otro" },
  { id: "casa_comida",    place: "casa",    emoji: "🍲", label: "Comida" },
  { id: "casa_bebida",    place: "casa",    emoji: "🥤", label: "Bebidas" },
  { id: "casa_merienda",  place: "casa",    emoji: "🍪", label: "Meriendas" },
];
export const WEEK_PICK_MAP = new Map(WEEK_PICKS.map((p) => [p.id, p]));

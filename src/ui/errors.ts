/**
 * Central validation-error explanations (T15, spec S6).
 *
 * Every typed issue code the template upload / compile / save path can
 * produce maps to a plain-language Spanish WHY and HOW-TO-FIX. The compiler's
 * raw technical message and machine code stay available as secondary debug
 * detail, never as the primary user-facing copy.
 *
 * Codes are enumerated from the real error surfaces — do not add a code no
 * producer emits: `CompileError` and `ManifestError` (`src/compiler/`),
 * `DesignIssue` (`src/ui/designer.ts`) and the shell IPC validation paths
 * (`electron/shell-ipc.ts`).
 *
 * Unknown/unmapped codes deliberately return no `why`/`fix`: the renderer
 * falls back to the raw message instead of inventing an explanation.
 */

export interface ErrorExplanation {
  /** Plain-language Spanish cause (shown as the primary message). */
  why: string;
  /** Plain-language Spanish way forward (shown after the cause). */
  fix: string;
}

export interface ExplainableIssue {
  /** Machine code emitted by the compiler/manifest/designer/IPC. */
  code?: string;
  /** Raw technical message (kept as secondary debug detail). */
  message?: string;
  token?: string;
  field?: string;
}

export interface ExplainedIssue extends ExplainableIssue {
  why?: string;
  fix?: string;
}

/**
 * Single source of truth for every typed validation issue code. The `why`
 * explains what is wrong in plain language; the `fix` tells the user what to
 * change in their template folder.
 */
export const ERROR_EXPLANATIONS: Readonly<Record<string, ErrorExplanation>> = Object.freeze({
  invalid_json: {
    why: "El archivo widget.json no es un JSON válido: tiene un error de sintaxis (una coma, comilla o llave de más o de menos).",
    fix: "Abrí widget.json en un editor y corregí la sintaxis, o borrá el archivo si no lo necesitás: la app completa el tipo y el tamaño automáticamente.",
  },
  invalid_shape: {
    why: "widget.json tiene el formato equivocado: falta un campo obligatorio o un valor es del tipo incorrecto (por ejemplo, «variables» sin ser una lista o «designSystem» sin ser true/false).",
    fix: "Revisá que widget.json sea un objeto con «type» de texto, «size» con width y height numéricos, y «variables»/«designSystem» con el tipo correcto; o borralo para usar los valores por defecto.",
  },
  unknown_type: {
    why: "widget.json declara un tipo de widget que la app no conoce.",
    fix: "Usá en «type» el id de un widget existente o el del widget que elegiste en el Diseñador, o borrá widget.json: la app fuerza el tipo del widget seleccionado.",
  },
  invalid_size: {
    why: "widget.json declara un tamaño inválido: «size» debe tener width y height como números enteros positivos.",
    fix: "Corregí «size» a algo como { \"width\": 300, \"height\": 100 }, medí tu diseño en la vista previa o borrá widget.json para que la app lo mida sola.",
  },
  unknown_variable: {
    why: "El diseño o widget.json nombra una variable swc: que no existe en el catálogo de la app.",
    fix: "Revisá el id exacto en la lista de variables de la documentación del widget (por ejemplo swc:last_follow.name) y corregí la referencia; la variable debe estar en el catálogo.",
  },
  invalid_config: {
    why: "La sección «config» de widget.json está mal armada: el objetivo (target/mode) o los textos (label/default) tienen un valor inválido.",
    fix: "Corregí config.goal a { \"target\": número positivo, \"mode\": \"total\" o \"session\" } y cada config.texts.<slot> a { \"label\": texto no vacío, \"default\": texto }; o quitá el bloque config y configurá los textos y la meta desde el Diseñador.",
  },
  unknown_token: {
    why: "El template usa una variable {{swc:…}} que no existe en el catálogo: el id está mal escrito, el índice [N] está mal formado o el campo .algo no corresponde a esa variable.",
    fix: "Copiá el token exacto desde la lista de variables de la documentación del widget (por ejemplo {{swc:last_follow.name}}) y revisá que el id, el índice y el campo pertenezcan al catálogo.",
  },
  unknown_event: {
    why: "El template usa data-swc-anim con un evento que no es un hook swc:on.* válido.",
    fix: "Cambiá el valor de data-swc-anim por uno de los eventos soportados: follow, sub, gift, donation, redeem, host, pin, poll, chat, stream_live, stream_offline, milestone o keyword.",
  },
  missing_html: {
    why: "La carpeta no tiene un index.html utilizable, así que no hay nada para compilar.",
    fix: "Elegí la carpeta que contiene directamente index.html (no su carpeta padre), asegurate de que el archivo no esté vacío y volvé a subirla.",
  },
  compile: {
    why: "El diseño no se pudo procesar al compilarlo, por un problema en el HTML, CSS o JS del template.",
    fix: "Revisá que los archivos sean HTML/CSS/JS válidos, sin tokens {{swc:…}} ni eventos sueltos mal escritos, y volvé a subir la carpeta.",
  },
  invalid_id: {
    why: "El identificador del widget no es válido: solo puede tener letras, números, guion bajo y guion medio.",
    fix: "Elegí el widget desde la lista del Diseñador en lugar de pasar un id manual; el id lo fija la app.",
  },
  no_channel: {
    why: "No hay un canal conectado o elegido para publicar el widget.",
    fix: "Conectá tu cuenta de Kick o agregá un canal en Canales y volvé a intentar.",
  },
  missing_design: {
    why: "No se recibió ningún diseño para compilar.",
    fix: "Elegí la carpeta del template con «Reemplazar template (carpeta)…» y volvé a intentar.",
  },
});

/**
 * Adds the plain-language `why`/`fix` for a known code; an unmapped code is
 * returned unchanged (raw `message` preserved, no invented explanation).
 */
export function explainIssue<T extends ExplainableIssue>(
  issue: T,
): T & { why?: string; fix?: string } {
  const code = typeof issue.code === "string" ? issue.code : "";
  const explanation =
    code !== "" && Object.prototype.hasOwnProperty.call(ERROR_EXPLANATIONS, code)
      ? ERROR_EXPLANATIONS[code]
      : undefined;
  if (explanation === undefined) return { ...issue };
  return { ...issue, why: explanation.why, fix: explanation.fix };
}

/**
 * Publishes the map to the sandboxed renderer (index.html loads the compiled
 * errors.js as a module) so the per-widget docs modal renders the
 * common-errors table from this single source of truth instead of duplicating
 * its strings. Skipped in Node (Electron main, tests), where no document
 * exists.
 */
interface ErrorMapScope {
  document?: unknown;
  __SWC_ERROR_EXPLANATIONS?: unknown;
}
const errorMapScope = globalThis as ErrorMapScope;
if (typeof errorMapScope.document !== "undefined") {
  errorMapScope.__SWC_ERROR_EXPLANATIONS = ERROR_EXPLANATIONS;
}

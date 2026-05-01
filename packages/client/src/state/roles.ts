export const ROLE_MAP: Record<string, string> = {
  'android.widget.Button': 'button',
  'android.widget.ImageButton': 'button',
  'android.widget.CheckBox': 'checkbox',
  'android.widget.RadioButton': 'radio',
  'android.widget.Switch': 'switch',
  'android.widget.ToggleButton': 'toggle',
  'android.widget.EditText': 'textbox',
  'android.widget.AutoCompleteTextView': 'textbox',
  'android.widget.TextView': 'text',
  'android.widget.ImageView': 'image',
  'android.widget.ListView': 'list',
  'android.widget.RecyclerView': 'list',
  'android.widget.ScrollView': 'scrollview',
  'android.widget.HorizontalScrollView': 'scrollview',
  'android.widget.ProgressBar': 'progressbar',
  'android.widget.SeekBar': 'slider',
  'android.widget.ViewGroup': 'group',
  'android.view.View': 'view',
  'android.view.ViewGroup': 'group',
}

// roleDescription values that don't match a Device.getByRole token verbatim.
// Only normalize known mismatches ('image' → 'img').
const ROLE_DESCRIPTION_ALIASES: Record<string, string> = {
  image: 'img',
}

export function deriveRole(className: string, roleDescription?: string): string | undefined {
  if (roleDescription) {
    const r = roleDescription.toLowerCase()
    return ROLE_DESCRIPTION_ALIASES[r] ?? r
  }
  if (!className) return undefined
  const exact = ROLE_MAP[className]
  if (exact) return exact
  const short = className.split('.').pop() ?? ''
  if (short.endsWith('Button')) return 'button'
  if (short.endsWith('EditText')) return 'textbox'
  if (short.endsWith('TextView')) return 'text'
  if (short.endsWith('CheckBox')) return 'checkbox'
  if (short.endsWith('RecyclerView') || short.endsWith('ListView')) return 'list'
  return undefined
}

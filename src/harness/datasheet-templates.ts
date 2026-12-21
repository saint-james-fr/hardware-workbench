/**
 * Category templates for the normalized datasheet export.
 *
 * Templates are deliberately advisory/open: they list the important parameters current designs
 * need and how to match them, while the export schema still accepts custom sections, extra fields
 * and explicit `gaps` acknowledgements. Completeness checks use these aliases to tell an
 * acknowledged gap ("datasheet does not state it") from a silent omission.
 */

export type DatasheetTemplateParameter = {
  key: string;
  label: string;
  sections: readonly string[];
  aliases: readonly string[];
  hint: string;
};

export type DatasheetTemplate = {
  category: string;
  aliases: readonly string[];
  description: string;
  parameters: readonly DatasheetTemplateParameter[];
};

const STANDARD_SECTIONS = ['absolute_maximum', 'recommended_operating', 'electrical', 'mechanical'] as const;

export const DATASHEET_TEMPLATES: readonly DatasheetTemplate[] = [
  {
    category: 'op-amp',
    aliases: ['op-amp', 'opamp', 'operational-amplifier', 'op-amp'],
    description: 'Operational amplifier (single/dual/quad): supply limits, DC accuracy, AC, noise and thermal.',
    parameters: [
      {
        key: 'supply_abs_max',
        label: 'Supply voltage (absolute maximum)',
        sections: ['absolute_maximum'],
        aliases: ['supply voltage', 'vs', 'vcc'],
        hint: 'Absolute maximum supply rating for the ordered package/chip variant (stress limit only).',
      },
      {
        key: 'supply_recommended',
        label: 'Supply voltage (recommended operating)',
        sections: ['recommended_operating'],
        aliases: ['supply voltage', 'vs', 'vcc'],
        hint: 'Recommended/min-max supply for the ordered package/chip variant.',
      },
      {
        key: 'input_offset_voltage',
        label: 'Input offset voltage',
        sections: ['electrical'],
        aliases: ['input offset voltage', 'vos'],
        hint: 'VOS min/typ/max with VS, temperature and package conditions; record full-range max if different.',
      },
      {
        key: 'input_offset_drift',
        label: 'Input offset voltage drift',
        sections: ['electrical'],
        aliases: ['input offset voltage drift', 'offset voltage drift', 'dvos/dt', 'dvos dt'],
        hint: 'dVOS/dT over the specified temperature range.',
      },
      {
        key: 'input_bias_current',
        label: 'Input bias current',
        sections: ['electrical'],
        aliases: ['input bias current', 'ib'],
        hint: 'IB at 25°C and over temperature; note FET vs bipolar part suffix.',
      },
      {
        key: 'input_offset_current',
        label: 'Input offset current',
        sections: ['electrical'],
        aliases: ['input offset current', 'ios'],
        hint: 'IOS at 25°C and over temperature.',
      },
      {
        key: 'common_mode_input',
        label: 'Common-mode input voltage range',
        sections: ['electrical'],
        aliases: ['common-mode input voltage', 'common mode input voltage', 'common mode input', 'vcm'],
        hint: 'Guaranteed and typical VCM range; note rail-relative formulas for single-supply parts.',
      },
      {
        key: 'output_swing',
        label: 'Output voltage swing',
        sections: ['electrical'],
        aliases: ['output voltage swing', 'peak output voltage', 'maximum peak output voltage swing', 'vom'],
        hint: 'VOM with load resistance and temperature conditions.',
      },
      {
        key: 'open_loop_gain',
        label: 'Open-loop voltage gain',
        sections: ['electrical'],
        aliases: ['open-loop voltage gain', 'open loop voltage gain', 'open loop gain', 'aol'],
        hint: 'AOL conditions (VS, VO, RL, temperature).',
      },
      {
        key: 'gbw',
        label: 'Gain-bandwidth product',
        sections: ['electrical'],
        aliases: ['gain-bandwidth', 'gain bandwidth', 'gbw'],
        hint: 'GBW per package/die variant (e.g. TL07xH vs TL07xC).',
      },
      {
        key: 'cmrr',
        label: 'Common-mode rejection ratio',
        sections: ['electrical'],
        aliases: ['common-mode rejection', 'common mode rejection', 'cmrr'],
        hint: 'CMRR min/typ at stated VCM/RS.',
      },
      {
        key: 'psrr',
        label: 'Power-supply rejection ratio',
        sections: ['electrical'],
        aliases: [
          'power supply rejection',
          'power-supply rejection',
          'input offset voltage versus power supply',
          'psrr',
        ],
        hint: 'PSRR min/typ at stated supply range.',
      },
      {
        key: 'quiescent_current',
        label: 'Quiescent current',
        sections: ['electrical'],
        aliases: ['quiescent current', 'iq'],
        hint: 'Per amplifier/package at stated supply and load.',
      },
      {
        key: 'slew_rate',
        label: 'Slew rate',
        sections: ['electrical'],
        aliases: ['slew rate', 'sr'],
        hint: 'SR with VI/CL/RL conditions.',
      },
      {
        key: 'noise',
        label: 'Input voltage noise',
        sections: ['electrical'],
        aliases: ['input voltage noise', 'noise density', 'input current noise', 'en'],
        hint: 'Voltage noise density (frequency) or peak-to-peak / RMS noise.',
      },
      {
        key: 'thd',
        label: 'Total harmonic distortion',
        sections: ['electrical'],
        aliases: ['total harmonic distortion', 'thd'],
        hint: 'THD/THD+N with output amplitude, gain, frequency and load conditions.',
      },
      {
        key: 'thermal_resistance',
        label: 'Thermal resistance (RθJA)',
        sections: ['electrical', 'mechanical'],
        aliases: ['thermal resistance', 'junction-to-ambient', 'junction to ambient', 'rθja', 'rthja'],
        hint: 'Package-specific junction-to-ambient thermal resistance (e.g. P/PDIP column).',
      },
    ],
  },
  {
    category: 'regulator',
    aliases: ['regulator', 'linear-regulator', 'ldo', 'voltage-regulator'],
    description: 'Fixed/linear voltage regulator: input/output limits, regulation, current and thermal.',
    parameters: [
      {
        key: 'input_voltage_abs_max',
        label: 'Input voltage (absolute maximum)',
        sections: ['absolute_maximum'],
        aliases: ['input voltage', 'vin'],
        hint: 'VIN absolute maximum for the chip/package variant.',
      },
      {
        key: 'input_voltage_recommended',
        label: 'Input voltage (recommended operating)',
        sections: ['recommended_operating'],
        aliases: ['input voltage', 'vin'],
        hint: 'Recommended VIN range/limits for the ordered chip variant.',
      },
      {
        key: 'output_voltage',
        label: 'Output voltage',
        sections: ['electrical'],
        aliases: ['output voltage', 'regulated output', 'vo'],
        hint: 'VOUT min/typ/max with VIN, IO and temperature conditions; include full-range limits.',
      },
      {
        key: 'output_current',
        label: 'Output current capability',
        sections: ['recommended_operating', 'electrical'],
        aliases: ['continuous output current', 'output current', 'maximum output current', 'io'],
        hint: 'Maximum/continuous IO from recommended conditions.',
      },
      {
        key: 'quiescent_current',
        label: 'Quiescent current',
        sections: ['electrical'],
        aliases: ['quiescent current', 'iq'],
        hint: 'IQ typ/max at stated temperature.',
      },
      {
        key: 'line_regulation',
        label: 'Line regulation',
        sections: ['electrical'],
        aliases: ['line regulation'],
        hint: 'ΔVO vs VIN swing at stated load/temperature.',
      },
      {
        key: 'load_regulation',
        label: 'Load regulation',
        sections: ['electrical'],
        aliases: ['load regulation'],
        hint: 'ΔVO vs IO swing at stated temperature.',
      },
      {
        key: 'ripple_rejection',
        label: 'Ripple rejection',
        sections: ['electrical'],
        aliases: ['ripple rejection', 'ripple rejection ratio'],
        hint: 'ΔVIN/ΔVO at stated frequency and input range.',
      },
      {
        key: 'dropout_headroom',
        label: 'Dropout / minimum input voltage (headroom)',
        sections: ['electrical'],
        aliases: ['minimum input voltage', 'dropout', 'headroom', 'vin(min)', 'vin min'],
        hint: 'Minimum VIN to maintain regulation/dropout at stated load and ΔVO threshold.',
      },
      {
        key: 'peak_output_current',
        label: 'Peak output current',
        sections: ['electrical'],
        aliases: ['peak output current', 'ipk'],
        hint: 'Current-limit/peak current typ at stated temperature.',
      },
      {
        key: 'thermal_resistance',
        label: 'Thermal resistance (RθJA)',
        sections: ['electrical', 'mechanical'],
        aliases: ['thermal resistance', 'junction-to-ambient', 'junction to ambient', 'rθja', 'rthja'],
        hint: 'Package-specific RθJA (e.g. TO-92/LP vs SOIC) for thermal calculations.',
      },
    ],
  },
  {
    category: 'digital-potentiometer',
    aliases: ['digital-potentiometer', 'digital-pot', 'digipot', 'digital pot'],
    description: 'SPI digital potentiometer: supply, resistor/wiper specs, linearity, timing and current.',
    parameters: [
      {
        key: 'supply_abs_max',
        label: 'Supply voltage (absolute maximum)',
        sections: ['absolute_maximum'],
        aliases: ['supply voltage', 'vdd'],
        hint: 'VDD absolute maximum rating.',
      },
      {
        key: 'operating_voltage',
        label: 'Operating voltage range',
        sections: ['recommended_operating', 'electrical'],
        aliases: ['operating voltage range', 'operating voltage', 'supply voltage range', 'vdd'],
        hint: 'Recommended VDD operating range.',
      },
      {
        key: 'nominal_resistance',
        label: 'Nominal end-to-end resistance',
        sections: ['electrical'],
        aliases: ['nominal resistance', 'end-to-end resistance', 'total resistance', 'resistance value'],
        hint: 'Resistance version of the ordered part (10k/50k/100k) with tolerance and TA.',
      },
      {
        key: 'wiper_resistance',
        label: 'Wiper resistance',
        sections: ['electrical'],
        aliases: ['wiper resistance', 'rw'],
        hint: 'RW at VDD/current/code conditions.',
      },
      {
        key: 'inl',
        label: 'Integral non-linearity (INL)',
        sections: ['electrical'],
        aliases: ['integral non-linearity', 'integral nonlinearity', 'inl'],
        hint: 'INL in voltage-divider mode (LSB) and conditions.',
      },
      {
        key: 'dnl',
        label: 'Differential non-linearity (DNL)',
        sections: ['electrical'],
        aliases: ['differential non-linearity', 'differential nonlinearity', 'dnl'],
        hint: 'DNL in voltage-divider mode (LSB) and conditions.',
      },
      {
        key: 'tempco',
        label: 'Temperature coefficient (tempco)',
        sections: ['electrical'],
        aliases: ['tempco', 'temperature coefficient'],
        hint: 'Rheostat or divider tempco in ppm/°C.',
      },
      {
        key: 'wiper_current',
        label: 'Wiper current',
        sections: ['electrical'],
        aliases: ['wiper current', 'iw'],
        hint: 'Maximum/minimum wiper current rating.',
      },
      {
        key: 'bandwidth',
        label: 'Bandwidth (-3 dB)',
        sections: ['electrical'],
        aliases: ['bandwidth', 'bandwidth -3 db', '-3db bandwidth'],
        hint: 'BW at stated VDD/load/code.',
      },
      {
        key: 'clock_frequency',
        label: 'SPI clock frequency',
        sections: ['electrical'],
        aliases: ['clock frequency', 'fclk', 'sck frequency'],
        hint: 'Maximum FCLK with VDD condition.',
      },
      {
        key: 'spi_timing',
        label: 'Data setup / hold time',
        sections: ['electrical'],
        aliases: ['data input setup time', 'data input hold time', 'setup time', 'hold time', 'tsu', 'thd'],
        hint: 'SPI input setup/hold (and other required AC timing) minimums.',
      },
      {
        key: 'supply_current',
        label: 'Supply current',
        sections: ['electrical'],
        aliases: ['supply current', 'active supply current', 'static supply current', 'idda', 'idds'],
        hint: 'Active/static IDD with conditions.',
      },
    ],
  },
  {
    category: 'audio-delay',
    aliases: ['audio-delay', 'audio-dsp', 'delay-ic', 'echo-processor', 'audio-processor'],
    description: 'Audio delay/echo/DSP IC: supply, delay/clock, noise/distortion and supply current.',
    parameters: [
      {
        key: 'supply_voltage',
        label: 'Supply voltage / operating range',
        sections: ['absolute_maximum', 'recommended_operating', 'electrical'],
        aliases: ['supply voltage', 'operating voltage', 'recommended supply', 'vcc', 'operating supply'],
        hint: 'Absolute maximum and recommended supply if the datasheet states them; otherwise record a gap.',
      },
      {
        key: 'delay_time',
        label: 'Delay time / delay range',
        sections: ['electrical'],
        aliases: ['delay time', 'delay range', 'delay', 'echo time'],
        hint: 'Delay range vs external resistor/clock, or record a gap when only an application note exists.',
      },
      {
        key: 'snr',
        label: 'Signal-to-noise ratio',
        sections: ['electrical'],
        aliases: ['signal-to-noise', 'signal to noise', 'snr'],
        hint: 'SNR typ/min with conditions.',
      },
      {
        key: 'thd',
        label: 'Total harmonic distortion',
        sections: ['electrical'],
        aliases: ['total harmonic distortion', 'thd', 'distortion'],
        hint: 'THD typ/max with amplitude/frequency conditions.',
      },
      {
        key: 'vco_clock',
        label: 'VCO / clock frequency or external resistor',
        sections: ['electrical'],
        aliases: ['vco', 'clock frequency', 'external vco resistor', 'external resistor', 'clock'],
        hint: 'VCO/clock range or external resistor range controlling delay.',
      },
      {
        key: 'supply_current',
        label: 'Supply current',
        sections: ['electrical'],
        aliases: ['supply current', 'operating current', 'quiescent current', 'current consumption', 'idd'],
        hint: 'Typical/max operating current, or record a gap if not stated.',
      },
    ],
  },
  {
    category: 'switch',
    aliases: ['switch', 'pushbutton-switch', 'pushbutton', 'button-switch'],
    description: 'Panel/PCB switch: contact ratings, life/force/travel and panel stack-up dimensions.',
    parameters: [
      {
        key: 'contact_rating',
        label: 'Contact rating',
        sections: ['electrical'],
        aliases: ['contact rating', 'load rating', 'contact capacity'],
        hint: 'Voltage/current load rating (e.g. 1A @ 9VDC).',
      },
      {
        key: 'electrical_life',
        label: 'Electrical life',
        sections: ['electrical'],
        aliases: ['electrical life', 'electrical endurance', 'life'],
        hint: 'Rated cycle count.',
      },
      {
        key: 'contact_resistance',
        label: 'Contact resistance',
        sections: ['electrical'],
        aliases: ['contact resistance'],
        hint: 'Initial contact resistance max.',
      },
      {
        key: 'insulation_resistance',
        label: 'Insulation resistance',
        sections: ['electrical'],
        aliases: ['insulation resistance'],
        hint: 'Insulation resistance at stated test voltage.',
      },
      {
        key: 'dielectric_strength',
        label: 'Dielectric strength',
        sections: ['electrical'],
        aliases: ['dielectric strength', 'dielectric'],
        hint: 'Proof voltage and duration.',
      },
      {
        key: 'travel',
        label: 'Travel',
        sections: ['electrical', 'mechanical'],
        aliases: ['full travel', 'travel'],
        hint: 'Actuator travel (per pole variant).',
      },
      {
        key: 'actuation_force',
        label: 'Actuation force',
        sections: ['electrical', 'mechanical'],
        aliases: ['actuation force', 'operating force'],
        hint: 'Actuation force for the ordered circuit/action variant.',
      },
      {
        key: 'operating_temperature',
        label: 'Operating temperature',
        sections: ['recommended_operating', 'electrical'],
        aliases: ['operating temperature'],
        hint: 'Operating temperature range.',
      },
      {
        key: 'panel_thickness',
        label: 'Panel thickness maximum',
        sections: ['recommended_operating', 'mechanical'],
        aliases: ['panel thickness'],
        hint: 'Maximum panel thickness for the bushing/thread.',
      },
      {
        key: 'body_height',
        label: 'Body height',
        sections: ['mechanical'],
        aliases: ['body height', 'body depth', 'body'],
        hint: 'Body/enclosure height before bushing/shoulder from the outline drawing.',
      },
      {
        key: 'bushing',
        label: 'Bushing dimensions/thread',
        sections: ['mechanical'],
        aliases: ['bushing height', 'bushing length', 'bushing diameter', 'bushing'],
        hint: 'Bushing height/diameter from the configurator/drawing.',
      },
      {
        key: 'mounting_thread',
        label: 'Mounting thread',
        sections: ['mechanical'],
        aliases: ['mounting thread', 'thread'],
        hint: 'Thread callout (e.g. M12 x 0.75).',
      },
      {
        key: 'panel_cutout',
        label: 'Panel cutout',
        sections: ['mechanical'],
        aliases: ['panel cutout', 'cutout'],
        hint: 'Panel cutout diameter/tolerance from the drawing.',
      },
      {
        key: 'actuator_diameter',
        label: 'Actuator diameter',
        sections: ['mechanical'],
        aliases: ['actuator diameter', 'actuator'],
        hint: 'Actuator/button diameter for cap and panel clearance.',
      },
    ],
  },
  {
    category: 'potentiometer',
    aliases: ['potentiometer', 'pot', 'rotary-potentiometer', 'trimmer'],
    description: 'Rotary potentiometer: resistance/value, ratings, rotation/life and panel stack-up dimensions.',
    parameters: [
      {
        key: 'total_resistance',
        label: 'Total resistance / resistance value',
        sections: ['electrical'],
        aliases: ['total resistance', 'resistance value', 'nominal resistance', 'resistance'],
        hint: 'Ordered resistance/taper value (e.g. B10K) and available range.',
      },
      {
        key: 'rated_power',
        label: 'Rated power',
        sections: ['electrical'],
        aliases: ['rated power', 'power rating', 'wattage'],
        hint: 'Rated dissipation watts at stated temperature; record a gap if absent.',
      },
      {
        key: 'max_voltage',
        label: 'Maximum operating voltage',
        sections: ['electrical'],
        aliases: ['maximum operating voltage', 'max voltage', 'rated voltage', 'working voltage'],
        hint: 'Maximum operating voltage.',
      },
      {
        key: 'rotational_angle',
        label: 'Total rotational angle',
        sections: ['electrical'],
        aliases: ['total rotational angle', 'rotational angle', 'rotation angle'],
        hint: 'Electrical rotation angle with tolerance.',
      },
      {
        key: 'rotation_life',
        label: 'Rotation life',
        sections: ['electrical'],
        aliases: ['rotation life', 'rotational life', 'life'],
        hint: 'Rated rotation cycles.',
      },
      {
        key: 'rotational_torque',
        label: 'Rotational torque',
        sections: ['electrical'],
        aliases: ['rotational torque', 'torque'],
        hint: 'Torque range (gf.cm) and stop strength.',
      },
      {
        key: 'insulation_resistance',
        label: 'Insulation resistance',
        sections: ['electrical'],
        aliases: ['insulation resistance'],
        hint: 'Insulation resistance at test voltage.',
      },
      {
        key: 'dielectric_strength',
        label: 'Dielectric strength',
        sections: ['electrical'],
        aliases: ['dielectric strength', 'dielectric'],
        hint: 'Proof voltage and duration.',
      },
      {
        key: 'taper',
        label: 'Taper / resistance law',
        sections: ['electrical'],
        aliases: ['taper', 'resistance law', 'resistance curve'],
        hint: 'Linear/log/rev-log taper code; record a gap if only order-code options exist.',
      },
      {
        key: 'body_depth',
        label: 'Body depth/height',
        sections: ['mechanical'],
        aliases: ['body depth', 'body height', 'body'],
        hint: 'Body depth from the mounting surface/bushing.',
      },
      {
        key: 'bushing',
        label: 'Bushing diameter/length',
        sections: ['mechanical'],
        aliases: ['bushing diameter', 'bushing length', 'bushing'],
        hint: 'Bushing diameter and length (e.g. Ø7mm, 5mm).',
      },
      {
        key: 'mounting_thread',
        label: 'Mounting thread',
        sections: ['mechanical'],
        aliases: ['mounting thread', 'thread'],
        hint: 'Thread callout (e.g. M7X0.75).',
      },
      {
        key: 'shaft_length',
        label: 'Shaft length',
        sections: ['mechanical'],
        aliases: ['shaft length'],
        hint: 'Ordered shaft length/code (e.g. 15F).',
      },
      {
        key: 'shaft_diameter',
        label: 'Shaft diameter',
        sections: ['mechanical'],
        aliases: ['shaft diameter'],
        hint: 'Shaft diameter (e.g. 6mm) and flat detail.',
      },
    ],
  },
];

/** Normalize text for alias matching (lowercase alphanumeric/unicode tokens separated by spaces). */
export const normalizeTemplateText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const findDatasheetTemplate = (category: string): DatasheetTemplate | null => {
  const normalized = normalizeTemplateText(category);
  if (normalized.length === 0) return null;
  for (const template of DATASHEET_TEMPLATES) {
    const names = [template.category, ...template.aliases].map(normalizeTemplateText);
    if (names.includes(normalized)) return template;
  }
  return null;
};

/** True when an entry text/parameter/symbol matches one of the template parameter aliases. */
export const templateParamMatchesText = (param: DatasheetTemplateParameter, text: string): boolean => {
  const normalized = ` ${normalizeTemplateText(text)} `;
  if (normalized.trim().length === 0) return false;
  return param.aliases.some((alias) => {
    const normalizedAlias = normalizeTemplateText(alias);
    if (normalizedAlias.length === 0) return false;
    return normalized.includes(` ${normalizedAlias} `);
  });
};

export const findDatasheetTemplateParameter = (
  template: DatasheetTemplate,
  text: string,
): DatasheetTemplateParameter | null => {
  const normalized = normalizeTemplateText(text);
  if (normalized.length === 0) return null;
  for (const param of template.parameters) {
    const names = [param.key, param.label, ...param.aliases];
    if (names.some((name) => normalizeTemplateText(name) === normalized)) return param;
  }
  return null;
};

export const DATASHEET_TEMPLATE_SECTIONS = STANDARD_SECTIONS;

export const formatDatasheetTemplatesMarkdown = (category?: string): string => {
  const templates =
    category !== undefined
      ? [findDatasheetTemplate(category)].filter((item): item is DatasheetTemplate => item !== null)
      : [...DATASHEET_TEMPLATES];
  if (templates.length === 0) {
    return [
      `No datasheet template for category "${category ?? ''}".`,
      `Available categories: ${DATASHEET_TEMPLATES.map((template) => template.category).join(', ')}`,
    ].join('\n');
  }
  const lines: string[] = [];
  for (const template of templates) {
    lines.push(`# Datasheet template — ${template.category}`, '');
    lines.push(template.description, '');
    for (const param of template.parameters) {
      lines.push(
        `- **${param.label}** (\`${param.key}\`) — sections: ${param.sections.map((section) => `\`${section}\``).join(', ')}`,
      );
      lines.push(`  - aliases: ${param.aliases.map((alias) => `"${alias}"`).join(', ')}`);
      lines.push(`  - hint: ${param.hint}`);
    }
    lines.push('');
    lines.push(
      'If the datasheet does not state a field, add a `gaps` entry (`{ "parameter": "<label>", "reason": "..." }` or `{ "section": "<section>", "reason": "..." }`).',
    );
    lines.push(
      'The export is open: add custom top-level parameter sections, `extra` fields on parameters, and `notes` as needed. See docs/conventions/datasheets.md.',
    );
    lines.push('');
  }
  return lines.join('\n');
};

export const datasheetTemplateSkeleton = (template: DatasheetTemplate): Record<string, unknown> => ({
  schema_version: 1,
  mpn: '<MPN>',
  identity: {
    manufacturer: '<manufacturer>',
    title: '<datasheet title>',
    category: template.category,
    package: '<package>',
    revision: '<datasheet revision/date>',
  },
  pins: {
    source: { page: 1, quote: '<verbatim pin table/figure quote>' },
    entries: [{ pin: '1', name: '<PIN NAME>', description: '<pin function>' }],
  },
  absolute_maximum: [],
  recommended_operating: [],
  electrical: [],
  mechanical: [],
  gaps: [],
  notes: [],
});

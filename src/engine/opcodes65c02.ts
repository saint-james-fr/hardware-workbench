// The W65C02S instruction set as one table, shared by the assembler, the disassembler and the simulated CPU.
// Lowercase mnemonics are the undefined opcodes (they act as NOPs of various sizes and lengths).

export type Mode =
  | 'imp'
  | 'acc'
  | 'imm'
  | 'zp'
  | 'zpx'
  | 'zpy'
  | 'abs'
  | 'abx'
  | 'aby'
  | 'ind'
  | 'izx'
  | 'izy'
  | 'izp'
  | 'aix'
  | 'rel'
  | 'zpr';

export const OPERAND_BYTES: Readonly<Record<Mode, number>> = {
  imp: 0,
  acc: 0,
  imm: 1,
  zp: 1,
  zpx: 1,
  zpy: 1,
  abs: 2,
  abx: 2,
  aby: 2,
  ind: 2,
  izx: 1,
  izy: 1,
  izp: 1,
  aix: 2,
  rel: 1,
  zpr: 2,
};

export interface Op {
  code: number;
  mnemonic: string;
  mode: Mode;
  documented: boolean;
}

// One row per high nibble, one entry per low nibble: MNEMONIC:mode. How many clocks each takes is in sim/cpu65.ts.
const MATRIX = `
BRK:imp ORA:izx nop:imm nop:imp TSB:zp ORA:zp ASL:zp RMB0:zp PHP:imp ORA:imm ASL:acc nop:imp TSB:abs ORA:abs ASL:abs BBR0:zpr
BPL:rel ORA:izy ORA:izp nop:imp TRB:zp ORA:zpx ASL:zpx RMB1:zp CLC:imp ORA:aby INC:acc nop:imp TRB:abs ORA:abx ASL:abx BBR1:zpr
JSR:abs AND:izx nop:imm nop:imp BIT:zp AND:zp ROL:zp RMB2:zp PLP:imp AND:imm ROL:acc nop:imp BIT:abs AND:abs ROL:abs BBR2:zpr
BMI:rel AND:izy AND:izp nop:imp BIT:zpx AND:zpx ROL:zpx RMB3:zp SEC:imp AND:aby DEC:acc nop:imp BIT:abx AND:abx ROL:abx BBR3:zpr
RTI:imp EOR:izx nop:imm nop:imp nop:zp EOR:zp LSR:zp RMB4:zp PHA:imp EOR:imm LSR:acc nop:imp JMP:abs EOR:abs LSR:abs BBR4:zpr
BVC:rel EOR:izy EOR:izp nop:imp nop:zpx EOR:zpx LSR:zpx RMB5:zp CLI:imp EOR:aby PHY:imp nop:imp nop:abs EOR:abx LSR:abx BBR5:zpr
RTS:imp ADC:izx nop:imm nop:imp STZ:zp ADC:zp ROR:zp RMB6:zp PLA:imp ADC:imm ROR:acc nop:imp JMP:ind ADC:abs ROR:abs BBR6:zpr
BVS:rel ADC:izy ADC:izp nop:imp STZ:zpx ADC:zpx ROR:zpx RMB7:zp SEI:imp ADC:aby PLY:imp nop:imp JMP:aix ADC:abx ROR:abx BBR7:zpr
BRA:rel STA:izx nop:imm nop:imp STY:zp STA:zp STX:zp SMB0:zp DEY:imp BIT:imm TXA:imp nop:imp STY:abs STA:abs STX:abs BBS0:zpr
BCC:rel STA:izy STA:izp nop:imp STY:zpx STA:zpx STX:zpy SMB1:zp TYA:imp STA:aby TXS:imp nop:imp STZ:abs STA:abx STZ:abx BBS1:zpr
LDY:imm LDA:izx LDX:imm nop:imp LDY:zp LDA:zp LDX:zp SMB2:zp TAY:imp LDA:imm TAX:imp nop:imp LDY:abs LDA:abs LDX:abs BBS2:zpr
BCS:rel LDA:izy LDA:izp nop:imp LDY:zpx LDA:zpx LDX:zpy SMB3:zp CLV:imp LDA:aby TSX:imp nop:imp LDY:abx LDA:abx LDX:aby BBS3:zpr
CPY:imm CMP:izx nop:imm nop:imp CPY:zp CMP:zp DEC:zp SMB4:zp INY:imp CMP:imm DEX:imp WAI:imp CPY:abs CMP:abs DEC:abs BBS4:zpr
BNE:rel CMP:izy CMP:izp nop:imp nop:zpx CMP:zpx DEC:zpx SMB5:zp CLD:imp CMP:aby PHX:imp STP:imp nop:abs CMP:abx DEC:abx BBS5:zpr
CPX:imm SBC:izx nop:imm nop:imp CPX:zp SBC:zp INC:zp SMB6:zp INX:imp SBC:imm NOP:imp nop:imp CPX:abs SBC:abs INC:abs BBS6:zpr
BEQ:rel SBC:izy SBC:izp nop:imp nop:zpx SBC:zpx INC:zpx SMB7:zp SED:imp SBC:aby PLX:imp nop:imp nop:abs SBC:abx INC:abx BBS7:zpr
`;

export const OPS: readonly Op[] = MATRIX.trim()
  .split(/\s+/)
  .map((cell, code): Op => {
    const [name, mode] = cell.split(':');
    return {
      code,
      mnemonic: name.toUpperCase(),
      mode: mode as Mode,
      documented: name === name.toUpperCase(),
    };
  });

if (OPS.length !== 256) throw new Error(`Opcode table has ${OPS.length} entries`);

/** Mnemonic → mode → opcode, documented opcodes only. */
export const ENCODE: ReadonlyMap<string, ReadonlyMap<Mode, number>> = (() => {
  const map = new Map<string, Map<Mode, number>>();
  for (const op of OPS) {
    if (!op.documented) continue;
    if (!map.has(op.mnemonic)) map.set(op.mnemonic, new Map());
    map.get(op.mnemonic)!.set(op.mode, op.code);
  }
  return map;
})();

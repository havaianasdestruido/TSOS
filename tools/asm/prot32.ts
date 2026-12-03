// x86 32-bit protected-mode assembler: instruction-builder DSL (spec/02 §2.1, step 05)
// Modes: prot32 - 32-bit code segment (default operand 32, address 32)

export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;
export const R16 = { ax: 0, cx: 1, dx: 2, bx: 3, sp: 4, bp: 5, si: 6, di: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, ah: 4, ch: 5, dh: 6, bh: 7 } as const;
export const SREG = { es: 0, cs: 1, ss: 2, ds: 3, fs: 4, gs: 5 } as const;
export const CR = { cr0: 0, cr2: 2, cr3: 3, cr4: 4 } as const;

export type Reg32 = (typeof R32)[keyof typeof R32];
export type Reg16 = (typeof R16)[keyof typeof R16];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];

type FixupKind = "rel8" | "rel16" | "rel32" | "abs32" | "abs16";
interface Fixup { at: number; label: string; kind: FixupKind }

export class Asm32 {
  readonly org: number;
  private bytes: number[] = [];
  private labels = new Map<string, number>();
  private fixups: Fixup[] = [];

  constructor(opts: { org?: number } = {}) { this.org = opts.org ?? 0; }
  get here(): number { return this.org + this.bytes.length; }
  get offset(): number { return this.bytes.length; }

  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name, this.bytes.length);
    return this;
  }
  db(...vals: number[]): this { for (const v of vals) this.byte(v & 0xff); return this; }
  dw(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); } return this; }
  dd(...vals: number[]): this { for (const v of vals) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); this.byte((v >> 16)&0xff); this.byte((v>>24)&0xff); } return this; }
  dq(...vals: (number|bigint)[]): this {
    for (const v of vals) {
      const bi = typeof v === 'bigint' ? v : BigInt(v);
      this.byte(Number(bi & 0xFFn));
      this.byte(Number((bi>>8n)&0xFFn));
      this.byte(Number((bi>>16n)&0xFFn));
      this.byte(Number((bi>>24n)&0xFFn));
      this.byte(Number((bi>>32n)&0xFFn));
      this.byte(Number((bi>>40n)&0xFFn));
      this.byte(Number((bi>>48n)&0xFFn));
      this.byte(Number((bi>>56n)&0xFFn));
    }
    return this;
  }
  asciz(s: string): this {
    for (const ch of s) { const c = ch.codePointAt(0)!; if (c>0x7f) throw new Error(`non-ASCII ${ch}`); this.byte(c); }
    return this.byte(0);
  }
  ascii(s: string): this {
    for (const ch of s) { const c = ch.codePointAt(0)!; if (c>0x7f) throw new Error(`non-ASCII ${ch}`); this.byte(c); }
    return this;
  }
  padTo(size:number):this {
    if (this.bytes.length>size) throw new Error(`image ${this.bytes.length} exceeds ${size}`);
    while (this.bytes.length<size) this.bytes.push(0);
    return this;
  }
  align(n:number):this { while(this.bytes.length % n !==0) this.bytes.push(0); return this; }

  // -- basic control
  cli():this{return this.byte(0xfa);}
  sti():this{return this.byte(0xfb);}
  hlt():this{return this.byte(0xf4);}
  nop():this{return this.byte(0x90);}
  cld():this{return this.byte(0xfc);}
  ret():this{return this.byte(0xc3);}
  retf():this{return this.byte(0xcb);}
  int(n:number):this{return this.byte(0xcd).byte(n);}

  // -- moves
  movRI(r: Reg32, imm:number):this{return this.byte(0xb8+r).dword(imm);}
  movRL(r: Reg32, label:string):this{
    this.byte(0xb8+r);
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    return this.dword(0);
  }
  movR8I(r: Reg8, imm:number):this{return this.byte(0xb0+r).byte(imm);}
  movRR(dst:Reg32, src:Reg32):this{return this.byte(0x89).byte(0xc0 | (src<<3)|dst);}
  movRRRev(dst:Reg32, src:Reg32):this{return this.byte(0x8b).byte(0xc0 | (dst<<3)|src);} // mov dst, src via 8B
  movSR(s:SReg, r:Reg32):this{return this.byte(0x8e).byte(0xc0 | (s<<3)|r);}
  movRMSR(dst:Reg32, s:SReg):this{return this.byte(0x8c).byte(0xc0 | (s<<3)|dst);}

  xorRR(dst:Reg32, src:Reg32):this{return this.byte(0x31).byte(0xc0|(src<<3)|dst);}
  orRR(dst:Reg32, src:Reg32):this{return this.byte(0x09).byte(0xc0|(src<<3)|dst);}
  andRR(dst:Reg32, src:Reg32):this{return this.byte(0x21).byte(0xc0|(src<<3)|dst);}
  addRR(dst:Reg32, src:Reg32):this{return this.byte(0x01).byte(0xc0|(src<<3)|dst);}
  subRR(dst:Reg32, src:Reg32):this{return this.byte(0x29).byte(0xc0|(src<<3)|dst);}
  cmpRR(a:Reg32, b:Reg32):this{return this.byte(0x39).byte(0xc0|(b<<3)|a);}
  testRR(a:Reg32,b:Reg32):this{return this.byte(0x85).byte(0xc0|(b<<3)|a);}
  cmpRI(r:Reg32, imm:number):this{return this.byte(0x81).byte(0xf8|r).dword(imm);}
  addRI(r:Reg32, imm:number):this{return this.byte(0x81).byte(0xc0|r).dword(imm);}
  subRI(r:Reg32, imm:number):this{return this.byte(0x81).byte(0xe8|r).dword(imm);}
  andRI(r:Reg32, imm:number):this{return this.byte(0x81).byte(0xe0|r).dword(imm);}
  orRI(r:Reg32, imm:number):this{return this.byte(0x81).byte(0xc8|r).dword(imm);}
  shlRI(r:Reg32,cnt:number):this{return this.byte(0xc1).byte(0xe0|r).byte(cnt);}
  shrRI(r:Reg32,cnt:number):this{return this.byte(0xc1).byte(0xe8|r).byte(cnt);}
  shlCL(r:Reg32):this{return this.byte(0xd3).byte(0xe0|r);}
  shrCL(r:Reg32):this{return this.byte(0xd3).byte(0xe8|r);}

  // -- stack
  pushR(r:Reg32):this{return this.byte(0x50+r);}
  popR(r:Reg32):this{return this.byte(0x58+r);}
  pushI(imm:number):this{return this.byte(0x68).dword(imm);}
  pushI8(imm:number):this{return this.byte(0x6a).byte(imm);}
  pushF():this{return this.byte(0x9c);}
  popF():this{return this.byte(0x9d);}
  pusha():this{return this.byte(0x60);}
  popa():this{return this.byte(0x61);}

  // -- port io
  outDxAl():this{return this.byte(0xee);}
  inAlDx():this{return this.byte(0xec);}
  outDxEax():this{return this.byte(0xef);} // out dx,eax
  inEaxDx():this{return this.byte(0xed);}
  outImmAl(port:number):this{return this.byte(0xe6).byte(port);}
  inAlImm(port:number):this{return this.byte(0xe4).byte(port);}
  outImmEax(port:number):this{return this.byte(0xe7).byte(port);}
  inEaxImm(port:number):this{return this.byte(0xe5).byte(port);}

  // -- memory via direct absolute (mod 00 101) disp32
  // mov r32, [abs32]
  movRegMem(dst:Reg32, addr:number):this{return this.byte(0x8b).byte(0x05 | (dst<<3)).dword(addr);}
  movRegMemLabel(dst:Reg32, label:string):this{
    this.byte(0x8b).byte(0x05 | (dst<<3));
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    return this.dword(0);
  }
  movMemReg(addr:number, src:Reg32):this{return this.byte(0x89).byte(0x05|(src<<3)).dword(addr);}
  movMemRegLabel(label:string, src:Reg32):this{
    this.byte(0x89).byte(0x05|(src<<3));
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    return this.dword(0);
  }
  // mov byte ptr [abs], al
  movMem8Al(addr:number):this{return this.byte(0xa2).dword(addr);}
  movAlMem8(addr:number):this{return this.byte(0xa0).dword(addr);}
  movMem8AlLabel(label:string):this{ this.byte(0xa2); this.fixups.push({at:this.bytes.length, label, kind:"abs32"}); return this.dword(0); }
  movAlMem8Label(label:string):this{ this.byte(0xa0); this.fixups.push({at:this.bytes.length, label, kind:"abs32"}); return this.dword(0); }

  // -- control registers
  movEaxCr0():this{return this.byte(0x0f).byte(0x20).byte(0xc0);}
  movCr0Eax():this{return this.byte(0x0f).byte(0x22).byte(0xc0);}
  movEaxCr3():this{return this.byte(0x0f).byte(0x20).byte(0xd8);}
  movCr3Eax():this{return this.byte(0x0f).byte(0x22).byte(0xd8);}
  movEaxCr4():this{return this.byte(0x0f).byte(0x20).byte(0xe0);}
  movCr4Eax():this{return this.byte(0x0f).byte(0x22).byte(0xe0);}
  movRegCr(dst:Reg32, cr:number):this{
    // 0F 20 /r where reg field = cr, rm=dst
    return this.byte(0x0f).byte(0x20).byte(0xc0 | (cr<<3) | dst);
  }
  movCrReg(cr:number, src:Reg32):this{
    return this.byte(0x0f).byte(0x22).byte(0xc0 | (cr<<3) | src);
  }

  lgdt(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x15).dword(addr);} // lgdt [m16:32] via direct disp32: 0F 01 15 disp32 (mod 00 010 101)
  lgdtLabel(label:string):this{
    this.byte(0x0f).byte(0x01).byte(0x15);
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    return this.dword(0);
  }
  lidt(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x1d).dword(addr);}
  sgdt(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x05).dword(addr);}
  lidtLabel(label:string):this{ this.byte(0x0f).byte(0x01).byte(0x1d); this.fixups.push({at:this.bytes.length, label, kind:"abs32"}); return this.dword(0); }

  cpuid():this{return this.byte(0x0f).byte(0xa2);}
  rdmsr():this{return this.byte(0x0f).byte(0x32);}
  wrmsr():this{return this.byte(0x0f).byte(0x30);}
  invlpg(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x3d).dword(addr);}
  invlpgLabel(label:string):this{ this.byte(0x0f).byte(0x01).byte(0x3d); this.fixups.push({at:this.bytes.length, label, kind:"abs32"}); return this.dword(0); }
  wbinvd():this{return this.byte(0x0f).byte(0x09);}

  // -- jumps
  jmp(label:string):this{ // rel32 E9
    this.byte(0xe9);
    this.fixups.push({at:this.bytes.length, label, kind:"rel32"});
    return this.dword(0);
  }
  jmpShort(label:string):this{return this.rel8(0xeb,label);}
  jmpRel32(label:string):this{return this.jmp(label);}
  call(label:string):this{
    this.byte(0xe8);
    this.fixups.push({at:this.bytes.length, label, kind:"rel32"});
    return this.dword(0);
  }
  jz(label:string):this{ // 0F 84 rel32
    this.byte(0x0f).byte(0x84);
    this.fixups.push({at:this.bytes.length, label, kind:"rel32"});
    return this.dword(0);
  }
  jnz(label:string):this{ this.byte(0x0f).byte(0x85); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jc(label:string):this{ this.byte(0x0f).byte(0x82); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jnc(label:string):this{ this.byte(0x0f).byte(0x83); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jo(label:string):this{ this.byte(0x0f).byte(0x80); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  ja(label:string):this{ this.byte(0x0f).byte(0x87); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jbe(label:string):this{ this.byte(0x0f).byte(0x86); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jae(label:string):this{ this.byte(0x0f).byte(0x83); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jl(label:string):this{ this.byte(0x0f).byte(0x8c); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jge(label:string):this{ this.byte(0x0f).byte(0x8d); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jle(label:string):this{ this.byte(0x0f).byte(0x8e); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jg(label:string):this{ this.byte(0x0f).byte(0x8f); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }

  jzShort(label:string):this{return this.rel8(0x74,label);}
  jnzShort(label:string):this{return this.rel8(0x75,label);}
  jcShort(label:string):this{return this.rel8(0x72,label);}
  jncShort(label:string):this{return this.rel8(0x73,label);}

  farJmp(seg:number, offset:number):this{ return this.byte(0xea).dword(offset).word(seg); }
  farJmpLabel(label:string, seg:number):this{
    this.byte(0xea);
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    this.dword(0);
    return this.word(seg);
  }

  // lodsb/stosb with rep
  lodsb():this{return this.byte(0xac);}
  stosb():this{return this.byte(0xaa);}
  stosd():this{return this.byte(0xab);}
  movsb():this{return this.byte(0xa4);}
  movsd():this{return this.byte(0xa5);}
  repStosb():this{return this.byte(0xf3).byte(0xaa);}
  repMovsb():this{return this.byte(0xf3).byte(0xa4);}
  loop(label:string):this{return this.rel8(0xe2,label);}

  finish():Uint8Array{
    const out = Uint8Array.from(this.bytes);
    for(const f of this.fixups){
      const target = this.labels.get(f.label);
      if(target===undefined) throw new Error(`undefined label: ${f.label}`);
      if(f.kind==="abs32"){
        const v=this.org+target;
        out[f.at]=v&0xff; out[f.at+1]=(v>>8)&0xff; out[f.at+2]=(v>>16)&0xff; out[f.at+3]=(v>>24)&0xff;
      } else if(f.kind==="abs16"){
        const v=this.org+target;
        out[f.at]=v&0xff; out[f.at+1]=(v>>8)&0xff;
      } else if(f.kind==="rel8"){
        const rel=target-(f.at+1);
        if(rel<-128||rel>127) throw new Error(`rel8 out of range to ${f.label}: ${rel}`);
        out[f.at]=rel & 0xff;
      } else if(f.kind==="rel16"){
        const rel=target - (f.at+2);
        out[f.at]=rel &0xff; out[f.at+1]=(rel>>8)&0xff;
      } else if(f.kind==="rel32"){
        const rel=target - (f.at+4);
        out[f.at]=rel &0xff; out[f.at+1]=(rel>>8)&0xff; out[f.at+2]=(rel>>16)&0xff; out[f.at+3]=(rel>>24)&0xff;
      }
    }
    return out;
  }
  private rel8(op:number, label:string):this{ this.byte(op); this.fixups.push({at:this.bytes.length, label, kind:"rel8"}); return this.byte(0); }
  private byte(v:number):this{ if(!Number.isInteger(v)||v<-128||v>255) throw new Error(`byte out of range ${v}`); this.bytes.push(v&0xff); return this; }
  private word(v:number):this{ if(!Number.isInteger(v)||v<-32768||v>65535) throw new Error(`word out of range ${v}`); return this.byte(v&0xff).byte((v>>8)&0xff); }
  private dword(v:number):this{ if(!Number.isInteger(v)) throw new Error(`dword out of range ${v}`); const u=v>>>0; return this.byte(u&0xff).byte((u>>8)&0xff).byte((u>>16)&0xff).byte((u>>24)&0xff); }
}

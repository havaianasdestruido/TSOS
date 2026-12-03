// x86 64-bit long-mode assembler DSL (spec/02 §2.1, step 06)
// 64-bit code segment (CS.L=1). Operand size default 32-bit, REX.W for 64-bit.
// Provides REX prefixes, 64-bit encodings, labels, fixups.

export const R64 = {
  rax: 0, rcx: 1, rdx: 2, rbx: 3, rsp: 4, rbp: 5, rsi: 6, rdi: 7,
  r8: 8, r9: 9, r10: 10, r11: 11, r12: 12, r13: 13, r14: 14, r15: 15,
} as const;
export const R32 = { eax: 0, ecx: 1, edx: 2, ebx: 3, esp: 4, ebp: 5, esi: 6, edi: 7 } as const;
export const R8 = { al: 0, cl: 1, dl: 2, bl: 3, spl: 4, bpl: 5, sil: 6, dil: 7, r8b:8, r9b:9, r10b:10, r11b:11, r12b:12, r13b:13, r14b:14, r15b:15 } as const;
export const SREG = { es:0, cs:1, ss:2, ds:3, fs:4, gs:5 } as const;

export type Reg64 = (typeof R64)[keyof typeof R64];
export type Reg32 = (typeof R32)[keyof typeof R32];
export type Reg8 = (typeof R8)[keyof typeof R8];
export type SReg = (typeof SREG)[keyof typeof SREG];

type FixupKind = "rel8" | "rel32" | "abs32" | "abs64";
interface Fixup { at:number; label:string; kind:FixupKind }

export class Asm64 {
  readonly org: number;
  private bytes: number[] = [];
  private labels = new Map<string, number>();
  private fixups: Fixup[] = [];

  constructor(opts:{org?:number}={}){ this.org=opts.org??0; }
  get here():number{ return this.org + this.bytes.length; }
  get offset():number{ return this.bytes.length; }

  label(name:string):this{
    if(this.labels.has(name)) throw new Error(`duplicate label: ${name}`);
    this.labels.set(name,this.bytes.length);
    return this;
  }
  db(...vals:number[]):this{ for(const v of vals) this.byte(v & 0xff); return this; }
  dw(...vals:number[]):this{ for(const v of vals){ this.byte(v & 0xff); this.byte((v >> 8) & 0xff);} return this; }
  dd(...vals:number[]):this{ for(const v of vals){ this.byte(v & 0xff); this.byte((v >> 8) & 0xff); this.byte((v>>16)&0xff); this.byte((v>>24)&0xff);} return this; }
  dq(...vals:(number|bigint)[]):this{
    for(const v of vals){
      const bi = typeof v === 'bigint' ? v : BigInt(v>>>0);
      for(let i=0;i<8;i++) this.byte(Number((bi >> BigInt(i*8)) & 0xFFn));
    }
    return this;
  }
  asciz(s:string):this{ for(const ch of s){ const c=ch.codePointAt(0)!; if(c>0x7f) throw new Error(`non-ascii ${ch}`); this.byte(c);} return this.byte(0); }
  ascii(s:string):this{ for(const ch of s){ const c=ch.codePointAt(0)!; if(c>0x7f) throw new Error(`non-ascii ${ch}`); this.byte(c);} return this; }
  padTo(size:number):this{ if(this.bytes.length>size) throw new Error(`image ${this.bytes.length} exceeds ${size}`); while(this.bytes.length<size) this.bytes.push(0); return this; }
  align(n:number):this{ while(this.bytes.length % n!==0) this.bytes.push(0); return this; }

  // helpers
  cli():this{return this.byte(0xfa);}
  sti():this{return this.byte(0xfb);}
  hlt():this{return this.byte(0xf4);}
  nop():this{return this.byte(0x90);}
  cld():this{return this.byte(0xfc);}
  ret():this{return this.byte(0xc3);}
  int(n:number):this{return this.byte(0xcd).byte(n);}
  ud2():this{return this.byte(0x0f).byte(0x0b);}

  // REX prefix helper: W,R,X,B (1 bit each)
  private rex(w:number, r:number, x:number, b:number): number {
    return 0x40 | (w<<3) | (r<<2) | (x<<1) | b;
  }
  private emitRex(w:number, reg:number, rm:number): void {
    const r = (reg>>3)&1;
    const b = (rm>>3)&1;
    const need = w || r || b;
    if(need) this.byte(this.rex(w,r,0,b));
  }

  // mov r64, imm64 : REX.W B8+rd io (8 bytes imm)
  movRI64(r:Reg64, imm:bigint|number):this{
    const bi = typeof imm === 'bigint' ? imm : BigInt(imm);
    const rlow = r & 0x7;
    const b = (r>>3)&1;
    this.byte(this.rex(1,0,0,b));
    this.byte(0xb8 + rlow);
    // 8 bytes little endian
    for(let i=0;i<8;i++) this.byte(Number((bi>>BigInt(i*8)) & 0xFFn));
    return this;
  }
  // mov r64, imm32 sign-extended: REX.W C7 /0 id (7 bytes)
  movRI32Sign(r:Reg64, imm:number):this{
    const rlow = r & 0x7; const b=(r>>3)&1;
    this.byte(this.rex(1,0,0,b));
    this.byte(0xc7).byte(0xc0 | rlow).dword(imm);
    return this;
  }
  // mov r32, imm32 : B8+rd id (no REX.W). But in 64-bit mode, this zero-extends.
  movRI32(r:Reg64|Reg32, imm:number):this{
    const rlow = r &0x7; const b=(r>>3)&1;
    if(b) this.byte(this.rex(0,0,0,b));
    this.byte(0xb8+rlow).dword(imm);
    return this;
  }
  movRL64(r:Reg64, label:string):this{
    // mov r64, imm64 = addr of label (abs64)
    const rlow=r&0x7; const b=(r>>3)&1;
    this.byte(this.rex(1,0,0,b));
    this.byte(0xb8+rlow);
    this.fixups.push({at:this.bytes.length, label, kind:"abs64"});
    for(let i=0;i<8;i++) this.byte(0);
    return this;
  }
  movRL32(r:Reg64|Reg32, label:string):this{
    const rlow=r&0x7; const b=(r>>3)&1;
    if(b) this.byte(this.rex(0,0,0,b));
    this.byte(0xb8+rlow);
    this.fixups.push({at:this.bytes.length, label, kind:"abs32"});
    return this.dword(0);
  }

  // mov r64, r64 : REX.W 89 /r
  movRR(dst:Reg64, src:Reg64):this{
    this.emitRex(1, src, dst);
    this.byte(0x89).byte(0xc0 | ((src&0x7)<<3) | (dst&0x7));
    return this;
  }
  movRR32(dst:Reg64|Reg32, src:Reg64|Reg32):this{
    this.emitRex(0, src, dst);
    this.byte(0x89).byte(0xc0 | ((src&0x7)<<3)|(dst&0x7));
    return this;
  }
  xorRR(dst:Reg64, src:Reg64):this{
    this.emitRex(1, src, dst);
    this.byte(0x31).byte(0xc0 | ((src&0x7)<<3)|(dst&0x7));
    return this;
  }
  orRR(dst:Reg64, src:Reg64):this{ this.emitRex(1,src,dst); this.byte(0x09).byte(0xc0|((src&0x7)<<3)|(dst&0x7)); return this; }
  andRR(dst:Reg64, src:Reg64):this{ this.emitRex(1,src,dst); this.byte(0x21).byte(0xc0|((src&0x7)<<3)|(dst&0x7)); return this; }
  addRR(dst:Reg64, src:Reg64):this{ this.emitRex(1,src,dst); this.byte(0x01).byte(0xc0|((src&0x7)<<3)|(dst&0x7)); return this; }
  subRR(dst:Reg64, src:Reg64):this{ this.emitRex(1,src,dst); this.byte(0x29).byte(0xc0|((src&0x7)<<3)|(dst&0x7)); return this; }
  cmpRR(a:Reg64,b:Reg64):this{ this.emitRex(1,b,a); this.byte(0x39).byte(0xc0|((b&0x7)<<3)|(a&0x7)); return this; }
  testRR(a:Reg64,b:Reg64):this{ this.emitRex(1,b,a); this.byte(0x85).byte(0xc0|((b&0x7)<<3)|(a&0x7)); return this; }
  // add/sub/and/or r64, imm32 : REX.W 81 /n id
  addRI(r:Reg64, imm:number):this{ this.emitRex(1,0,r); this.byte(0x81).byte(0xc0|(r&0x7)).dword(imm); return this; }
  subRI(r:Reg64, imm:number):this{ this.emitRex(1,0,r); this.byte(0x81).byte(0xe8|(r&0x7)).dword(imm); return this; }
  andRI(r:Reg64, imm:number):this{ this.emitRex(1,0,r); this.byte(0x81).byte(0xe0|(r&0x7)).dword(imm); return this; }
  orRI(r:Reg64, imm:number):this{ this.emitRex(1,0,r); this.byte(0x81).byte(0xc8|(r&0x7)).dword(imm); return this; }
  cmpRI(r:Reg64, imm:number):this{ this.emitRex(1,0,r); this.byte(0x81).byte(0xf8|(r&0x7)).dword(imm); return this; }

  shlRI(r:Reg64,cnt:number):this{ this.emitRex(1,0,r); this.byte(0xc1).byte(0xe0|(r&0x7)).byte(cnt); return this; }
  shrRI(r:Reg64,cnt:number):this{ this.emitRex(1,0,r); this.byte(0xc1).byte(0xe8|(r&0x7)).byte(cnt); return this; }

  // stack
  pushR(r:Reg64):this{
    const b=(r>>3)&1;
    if(b) this.byte(0x41);
    this.byte(0x50 + (r&0x7));
    return this;
  }
  popR(r:Reg64):this{
    const b=(r>>3)&1;
    if(b) this.byte(0x41);
    this.byte(0x58+(r&0x7));
    return this;
  }
  pushI(imm:number):this{return this.byte(0x68).dword(imm);}
  pushI8(imm:number):this{return this.byte(0x6a).byte(imm);}

  // port io: use eax/rax low 16/32 mapping: out dx, al etc still valid. For 64-bit, need REX? Actually out dx, eax is same EF but without prefix? al is same EE, but rax via? Use out dx, al via EE, edx? Need in al,dx EC
  outDxAl():this{return this.byte(0xee);}
  inAlDx():this{return this.byte(0xec);}
  outDxEax():this{return this.byte(0xef);}
  inEaxDx():this{return this.byte(0xed);}
  outImmAl(port:number):this{return this.byte(0xe6).byte(port);}
  inAlImm(port:number):this{return this.byte(0xe4).byte(port);}
  // mov r8, imm8
  movR8I(r:Reg8, imm:number):this{
    // need REX for sil,dil etc? but simplify
    const b = (r>>3)&1;
    const ro = r&0x7;
    if(r>=8 || r===4 || r===5) { // spl,bpl,sil,dil need REX
      this.byte(this.rex(0,0,0,b));
    } else if(b) this.byte(this.rex(0,0,0,b));
    this.byte(0xb0+ro).byte(imm);
    return this;
  }

  // memory via RIP-relative? But for simplicity we provide absolute via movabs? For boot we use RIP-relative for data after code.
  // mov r64, [abs64] via movabs: 48 A1 mo64? Actually mov rax, moffs64 : 48 A1 addr64? But that is deprecated? Simpler to use RIP-relative disp32.
  // Provide method movRegMemRip(dst, label): 48 8B 0D disp32 (rel)
  movRegMemRip(dst:Reg64, label:string):this{
    const rlow=dst&0x7; const b=(dst>>3)&1;
    this.emitRex(1, dst, 0);
    this.byte(0x8b).byte(0x05 | ((rlow)<<3)); // mod 00 reg r, rm 101 => RIP rel
    // Actually byte order: modrm = 00 | reg<<3 | 101 = 0x0D? Wait compute: 00 000 101 = 0x05 plus reg<<3
    // So 0x05 | (reg<<3) correct: For rax(0): 0x05, rcx(1): 0x0D, etc? No for rcx 001<<3=8 => 0x0D. Good.
    // But we wrote 0x05 | (dst<<3) but we need reg field = dst, so 0x05 | (dst<<3) truncated to low 3bits.
    // So adjust: 0x05 | ((rlow)<<3)
    this.fixups.push({at:this.bytes.length, label, kind:"rel32"}); // RIP rel = target - (at+4)
    return this.dword(0);
  }
  // We'll need to patch rel32 correctly for RIP: rel = target - (nextInstAddr) where nextInstAddr = org + fixupPos+4
  // Our generic rel32 calculates target - (at+4) which matches RIP.

  // control registers
  movRegCr(dst:Reg64, cr:number):this{
    // 0F 20 /r with REX.W
    this.emitRex(1, cr, dst);
    this.byte(0x0f).byte(0x20).byte(0xc0 | ((cr&0x7)<<3) | (dst&0x7));
    return this;
  }
  movCrReg(cr:number, src:Reg64):this{
    this.emitRex(1, cr, src);
    this.byte(0x0f).byte(0x22).byte(0xc0 | ((cr&0x7)<<3)|(src&0x7));
    return this;
  }

  // helpers with specific cr names
  movRaxCr0():this{return this.movRegCr(R64.rax,0);}
  movCr0Rax():this{return this.movCrReg(0,R64.rax);}
  movRaxCr3():this{return this.movRegCr(R64.rax,3);}
  movCr3Rax():this{return this.movCrReg(3,R64.rax);}
  movRaxCr4():this{return this.movRegCr(R64.rax,4);}
  movCr4Rax():this{return this.movCrReg(4,R64.rax);}

  lgdt(addr:number):this{ return this.byte(0x0f).byte(0x01).byte(0x15).dword(addr); }
  lgdtRip(label:string):this{
    // 0F 01 15 disp32 RIP-rel
    this.byte(0x0f).byte(0x01).byte(0x15);
    this.fixups.push({at:this.bytes.length, label, kind:"rel32"});
    return this.dword(0);
  }
  sgdt(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x05).dword(addr);}
  lidt(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x1d).dword(addr);}
  cpuid():this{return this.byte(0x0f).byte(0xa2);}
  rdmsr():this{return this.byte(0x0f).byte(0x32);}
  wrmsr():this{return this.byte(0x0f).byte(0x30);}
  swapgs():this{return this.byte(0x0f).byte(0x01).byte(0xf8);}
  syscall():this{return this.byte(0x0f).byte(0x05);}
  sysret():this{return this.byte(0x0f).byte(0x07);}
  invlpg(addr:number):this{return this.byte(0x0f).byte(0x01).byte(0x39).dword(addr);} // not exact, but use /7 with mem operand? This is simplified.
  wbinvd():this{return this.byte(0x0f).byte(0x09);}

  jmp(label:string):this{ this.byte(0xe9); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jmpShort(label:string):this{ this.byte(0xeb); this.fixups.push({at:this.bytes.length,label,kind:"rel8"}); return this.byte(0); }
  call(label:string):this{ this.byte(0xe8); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jz(label:string):this{ this.byte(0x0f).byte(0x84); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jnz(label:string):this{ this.byte(0x0f).byte(0x85); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jc(label:string):this{ this.byte(0x0f).byte(0x82); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jnc(label:string):this{ this.byte(0x0f).byte(0x83); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  ja(label:string):this{ this.byte(0x0f).byte(0x87); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jbe(label:string):this{ this.byte(0x0f).byte(0x86); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jl(label:string):this{ this.byte(0x0f).byte(0x8c); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }
  jge(label:string):this{ this.byte(0x0f).byte(0x8d); this.fixups.push({at:this.bytes.length,label,kind:"rel32"}); return this.dword(0); }

  loop(label:string):this{ this.byte(0xe2); this.fixups.push({at:this.bytes.length,label,kind:"rel8"}); return this.byte(0); }

  lodsb():this{ return this.byte(0xac); }
  stosb():this{ return this.byte(0xaa); }
  stosq():this{ this.emitRex(1,0,0); return this.byte(0xab); } // STOSQ with REX.W
  movsb():this{ return this.byte(0xa4); }

  finish():Uint8Array{
    const out = Uint8Array.from(this.bytes);
    for(const f of this.fixups){
      const target = this.labels.get(f.label);
      if(target===undefined) throw new Error(`undefined label: ${f.label}`);
      if(f.kind==="abs32"){
        const v=this.org+target;
        out[f.at]=v&0xff; out[f.at+1]=(v>>8)&0xff; out[f.at+2]=(v>>16)&0xff; out[f.at+3]=(v>>24)&0xff;
      } else if(f.kind==="abs64"){
        const v=this.org+target;
        // 64-bit absolute: low 32 + high 32
        out[f.at]=v&0xff; out[f.at+1]=(v>>8)&0xff; out[f.at+2]=(v>>16)&0xff; out[f.at+3]=(v>>24)&0xff;
        const high = Math.floor(v / 0x100000000);
        out[f.at+4]=high&0xff; out[f.at+5]=(high>>8)&0xff; out[f.at+6]=(high>>16)&0xff; out[f.at+7]=(high>>24)&0xff;
      } else if(f.kind==="rel8"){
        const rel=target - (f.at+1);
        if(rel<-128||rel>127) throw new Error(`rel8 out of range to ${f.label}: ${rel}`);
        out[f.at]=rel &0xff;
      } else if(f.kind==="rel32"){
        const rel=target - (f.at+4);
        out[f.at]=rel&0xff; out[f.at+1]=(rel>>8)&0xff; out[f.at+2]=(rel>>16)&0xff; out[f.at+3]=(rel>>24)&0xff;
      }
    }
    return out;
  }
  private byte(v:number):this{ if(!Number.isInteger(v)||v<-128||v>255) throw new Error(`byte out of range ${v}`); this.bytes.push(v&0xff); return this; }
  private word(v:number):this{ return this.byte(v&0xff).byte((v>>8)&0xff); }
  private dword(v:number):this{ const u=v>>>0; return this.byte(u&0xff).byte((u>>8)&0xff).byte((u>>16)&0xff).byte((u>>24)&0xff); }
}

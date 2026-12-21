'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectCls } from '@/components/produtos/types';
import { CCLASSTRIB_ACEITOS, ROTULO_CCLASSTRIB, sugestaoCClassTrib } from '@/lib/ibscbs-classificacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function FiscalFields({
  f,
  set,
}: {
  f: any;
  set: (patch: any) => void;
}) {
  // IBS/CBS (mig 601): vazio = "Automático", a sugestão pela família — a mesma conta do servidor (`check:ibscbs`).
  const sugerida = sugestaoCClassTrib({ ncm: f.ncm, csosn: f.csosn, fichaId: f.fichaId, itemId: f.itemId });
  return (
    <details className="rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
        Fiscal (NFC-e) — NCM, CFOP, tributação
      </summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="produto-ncm" className="text-xs">NCM</Label>
          <Input id="produto-ncm" value={f.ncm} onChange={(e) => set({ ncm: e.target.value })} placeholder="21069090" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-cfop" className="text-xs">CFOP</Label>
          <Input id="produto-cfop" value={f.cfop} onChange={(e) => set({ cfop: e.target.value })} placeholder="5102" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-origem" className="text-xs">Origem</Label>
          <Input id="produto-origem" value={f.origem} onChange={(e) => set({ origem: e.target.value })} placeholder="0" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-csosn" className="text-xs">CSOSN (Simples)</Label>
          <Input id="produto-csosn" value={f.csosn} onChange={(e) => set({ csosn: e.target.value })} placeholder="102" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-cst-icms" className="text-xs">CST ICMS (Normal)</Label>
          <Input id="produto-cst-icms" value={f.cstIcms} onChange={(e) => set({ cstIcms: e.target.value })} placeholder="—" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-gtin" className="text-xs">GTIN / EAN</Label>
          <Input id="produto-gtin" value={f.gtin} onChange={(e) => set({ gtin: e.target.value })} placeholder="cód. de barras" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-cst-pis" className="text-xs">CST PIS</Label>
          <Input id="produto-cst-pis" value={f.cstPis} onChange={(e) => set({ cstPis: e.target.value })} placeholder="07" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-aliq-pis" className="text-xs">Alíq. PIS %</Label>
          <Input id="produto-aliq-pis" type="number" value={f.aliqPis} onChange={(e) => set({ aliqPis: e.target.value })} placeholder="0" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-cst-cofins" className="text-xs">CST COFINS</Label>
          <Input id="produto-cst-cofins" value={f.cstCofins} onChange={(e) => set({ cstCofins: e.target.value })} placeholder="07" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="produto-aliq-cofins" className="text-xs">Alíq. COFINS %</Label>
          <Input id="produto-aliq-cofins" type="number" value={f.aliqCofins} onChange={(e) => set({ aliqCofins: e.target.value })} placeholder="0" />
        </div>
        <div className="col-span-2 space-y-1 sm:col-span-3">
          <Label htmlFor="produto-ibscbs-cclass" className="text-xs">Classificação do IBS/CBS (cClassTrib)</Label>
          <select
            id="produto-ibscbs-cclass"
            className={`${selectCls} w-full`}
            value={f.ibscbsCClassTrib ?? ''}
            onChange={(e) => set({ ibscbsCClassTrib: e.target.value })}
            aria-describedby="produto-ibscbs-cclass-ajuda"
          >
            <option value="">Automático — {ROTULO_CCLASSTRIB[sugerida]}</option>
            {CCLASSTRIB_ACEITOS.map((c) => (
              <option key={c} value={c}>{ROTULO_CCLASSTRIB[c]}</option>
            ))}
          </select>
          <p id="produto-ibscbs-cclass-ajuda" className="text-[11px] text-muted-foreground">
            Vai na NFC-e da loja do Simples a partir de 01/03/2027. O automático segue a família: com ficha técnica, preparado na
            loja; bebida alcoólica, revenda ou com ST, tributação integral. Confira com o contador.
          </p>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">NCM é obrigatório para emitir NFC-e.</p>
    </details>
  );
}

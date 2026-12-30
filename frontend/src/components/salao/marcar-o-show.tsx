'use client';

import { useId, useState } from 'react';
import { Marca } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { FiltroSelect } from '@/components/ui/lista';
import { type ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { formularioDaNoite, horasDaNoite, NOITE_EM_BRANCO, noitePronta, type FormularioDaNoite, type GavetaDaNoite, type LojaNoSalao, type NoiteNaAba } from '@/lib/regras-do-salao';
import { Dica } from '@/components/seguranca-alimentos/pecas';

// MARCAR E MUDAR UM SHOW: o dia, a hora que a loja abre e fecha, a hora da música e o couvert. É por esta marca que o Regem sabe em que noite o
// couvert vale.

type Saida = { voltarPara: string; aoFechar: () => void; aoGravar: (g: GavetaDaNoite) => void };

export function MarcarOShow({ lojas, noites, ...saida }: Saida & { lojas: readonly LojaNoSalao[]; noites: readonly NoiteNaAba[] }) {
  const envio = useEnvio();
  const [lojaId, setLojaId] = useState(lojas[0]?.id ?? '');
  // A loja costuma abrir e tocar nas mesmas horas: começa pelas do próximo show dela.
  const comecoDe = (id: string): FormularioDaNoite => {
    const igual = noites.find((n) => n.lojaId === id);
    return igual ? { ...formularioDaNoite(igual), dia: '' } : NOITE_EM_BRANCO;
  };
  const [f, setF] = useState(() => comecoDe(lojaId));
  const hoje = lojas.find((l) => l.id === lojaId)?.hoje ?? '';
  const enviar = () => {
    if (!noitePronta(f)) return;
    const corpo = { lojaId, dia: f.dia, ...horasDaNoite(f) };
    void envio.mandar(corpo, (id) => apiSalao.marcarNoite({ ...corpo, id }), saida.aoGravar);
  };
  return (
    <QuadroDoEnvio titulo="Marcar um show" confirmar="Marcar" pronto={noitePronta(f)} voltarPara={saida.voltarPara} envio={envio} aoFechar={saida.aoFechar} aoEnviar={enviar}>
      {lojas.length > 1 && (
        <FiltroSelect
          id="salao-show-loja"
          rotulo="Loja"
          opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))}
          valor={lojaId}
          aoMudar={(id) => {
            setLojaId(id);
            setF((a) => ({ ...comecoDe(id), dia: a.dia }));
          }}
        />
      )}
      <Campos f={f} aoMudar={(m) => setF((a) => ({ ...a, ...m }))} hoje={hoje} />
    </QuadroDoEnvio>
  );
}

export function MudarOShow({ g, aoErro, ...saida }: Saida & { g: GavetaDaNoite; aoErro: (e: ApiError) => boolean }) {
  const envio = useEnvio();
  const [f, setF] = useState(() => formularioDaNoite(g));
  const enviar = () => {
    if (!noitePronta(f)) return;
    const corpo = { lojaId: g.lojaId, ...horasDaNoite(f), versao: g.versao };
    void envio.mandar(corpo, () => apiSalao.mudarNoite(g.id, corpo), saida.aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Mudar o show" confirmar="Guardar" pronto={noitePronta(f)} voltarPara={saida.voltarPara} envio={envio} aoFechar={saida.aoFechar} aoEnviar={enviar}>
      <Campos f={f} aoMudar={(m) => setF((a) => ({ ...a, ...m }))} hoje={null} />
    </QuadroDoEnvio>
  );
}

/** `hoje` nulo: o dia não muda. Quem errou o dia desmarca e marca de novo. */
function Campos({ f, aoMudar, hoje }: { f: FormularioDaNoite; aoMudar: (m: Partial<FormularioDaNoite>) => void; hoje: string | null }) {
  const id = useId();
  const hora = (campo: 'abre' | 'fecha' | 'tocaDe' | 'tocaAte', rotulo: string) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={`${id}-${campo}`}>{rotulo}</Label>
      <Input id={`${id}-${campo}`} type="time" value={f[campo]} onChange={(e) => aoMudar({ [campo]: e.target.value })} className="min-w-0" />
    </div>
  );
  return (
    <>
      {hoje !== null ? (
        <div className="space-y-1">
          <Label htmlFor={`${id}-dia`}>O dia do show</Label>
          <Input id={`${id}-dia`} type="date" value={f.dia} onChange={(e) => aoMudar({ dia: e.target.value })} aria-describedby={`${id}-dia-dica`} className="min-w-0 max-w-56" data-foco-inicial />
          <p id={`${id}-dia-dica`} className="break-words text-xs text-secondary-foreground">
            Vale também para um show que já aconteceu, até 30 dias atrás.
          </p>
        </div>
      ) : (
        <Dica>O dia não muda por aqui. Se o show mudou de dia, desmarque este e marque o outro.</Dica>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {hora('abre', 'A loja abre às')}
        {hora('fecha', 'A loja fecha às')}
        {hora('tocaDe', 'A música começa às')}
        {hora('tocaAte', 'A música termina às')}
      </div>
      <Marca id={`${id}-couvert`} marcada={f.comCouvert} aoMudar={(v) => aoMudar({ comCouvert: v })}>
        A loja cobra couvert nesta noite
      </Marca>
      {f.comCouvert && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-valor`}>Couvert, por pessoa</Label>
          <InputMoeda id={`${id}-valor`} value={f.couvert} onChange={(v) => aoMudar({ couvert: v })} descritoPor={`${id}-valor-dica`} className="max-w-40" />
          <p id={`${id}-valor-dica`} className="break-words text-xs text-secondary-foreground">
            O mesmo valor que vai na placa da entrada. O preço da comanda continua em Cadastros › Cardápio.
          </p>
        </div>
      )}
    </>
  );
}

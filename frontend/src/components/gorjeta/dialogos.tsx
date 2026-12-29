'use client';

import { useState } from 'react';
import type { ApiError } from '@/lib/api';
import { apiGorjeta } from '@/lib/api-gorjeta';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { GorjetaGravada, GorjetaNaTela, LojaNaTela, PlanilhaMandada, QualPergunta } from '@/lib/gorjeta';
import { cn } from '@/lib/utils';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { RecadoPelaPorta } from '@/components/prazos-pessoas/dialogo-do-recado';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { OQueAcontece, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';

// OS DIÁLOGOS DO MÊS: fechar e mandar pedem o PIN de aprovação; reabrir pede o motivo. O servidor devolve a página de agora em toda resposta,
// também na recusa de quem viu outra coisa: por isso `aoMudou` fecha o diálogo e a tela mostra o que mudou.

interface Comum {
  loja: LojaNaTela;
  voltarPara: string;
  aoFechar: () => void;
  aoMudou: (e: ApiError) => boolean;
}

/** `fora`: quem ficou de fora neste mês vai junto, porque a conta que a pessoa viu é a sem ele. */
export function FecharOMes({
  loja,
  pagina,
  fora,
  voltarPara,
  aoFechar,
  aoGravar,
  aoMudou,
}: Comum & { pagina: GorjetaNaTela; fora: readonly string[]; aoGravar: (r: GorjetaGravada) => void }) {
  const p = usePin(apiPrazos.pin);
  const envio = useEnvio(p);
  const f = loja.fechar;
  if (!f || !loja.versao) return null;
  const corpo = { loja: loja.id, mes: pagina.mes, versao: loja.versao, fora: [...fora] };
  const enviar = () => {
    if (!p.completo) return;
    void envio.mandar(corpo, (pedido) => apiGorjeta.fechar({ ...corpo, pin: p.pin, pedido }), aoGravar, aoMudou);
  };
  return (
    <QuadroDoEnvio titulo={f.titulo} confirmar="Fechar o mês" pronto={p.completo} voltarPara={voltarPara} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <OQueAcontece d={{ pares: f.linhas.map((l) => ({ ...l, nota: null })), textos: [f.texto] }} foco />
      <BlocoDoPin p={p} id="gorjeta-pin" oQue="Fechar o mês" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

const LETRAS_DO_MOTIVO = 300;

export function ReabrirOMes({ loja, pagina, voltarPara, aoFechar, aoGravar, aoMudou }: Comum & { pagina: GorjetaNaTela; aoGravar: (r: GorjetaGravada) => void }) {
  const envio = useEnvio();
  const [motivo, setMotivo] = useState('');
  const id = loja.fechamento?.id;
  if (!id) return null;
  const limpo = motivo.trim();
  const enviar = () => {
    if (!limpo) return;
    void envio.mandar({ id, motivo: limpo }, (pedido) => apiGorjeta.reabrir(id, { motivo: limpo, pedido }), aoGravar, aoMudou);
  };
  return (
    <QuadroDoEnvio titulo={`Reabrir ${pagina.nomeDoMes.toLocaleLowerCase('pt-BR')}?`} confirmar="Reabrir" pronto={!!limpo} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">Até você fechar de novo, ninguém vê a própria parte em Meu ponto. O fechamento de antes fica guardado.</p>
      <p className="break-words">O Regem não avisa a contabilidade. Se a planilha já foi, avise você.</p>
      <div className="space-y-1">
        <Label htmlFor="gorjeta-motivo">Por que reabrir</Label>
        <textarea
          id="gorjeta-motivo"
          data-foco-inicial
          rows={3}
          maxLength={LETRAS_DO_MOTIVO}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          disabled={envio.enviando}
          aria-describedby="gorjeta-motivo-dica"
          className={cn(AREA_DE_TEXTO, 'min-h-20')}
        />
        <p id="gorjeta-motivo-dica" className={`text-xs ${texto2}`}>
          Exemplo: faltou a saída de uma pessoa no dia 14. Fica no histórico, com o seu nome.
        </p>
      </div>
    </QuadroDoEnvio>
  );
}

export function MandarAPlanilha({ loja, voltarPara, aoFechar, aoMandar, aoMudou }: Comum & { aoMandar: (r: PlanilhaMandada) => void }) {
  const p = usePin(apiPrazos.pin);
  const envio = useEnvio(p);
  const id = loja.fechamento?.id;
  const e = loja.envio;
  if (!id || !e?.versao || !e.para) return null;
  const { versao } = e;
  const enviar = () => {
    if (!p.completo) return;
    void envio.mandar({ id, versao }, (pedido) => apiGorjeta.mandar(id, { versao, pin: p.pin, pedido }), aoMandar, aoMudou);
  };
  return (
    <QuadroDoEnvio titulo="Mandar a planilha à contabilidade?" confirmar="Mandar" pronto={p.completo} voltarPara={voltarPara} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <OQueAcontece d={{ pares: [{ nome: 'Para', valor: e.para, nota: 'Pelo WhatsApp da loja' }], textos: ['Vai o nome, o CPF e a parte de cada pessoa. Por isso pede o PIN.'] }} foco />
      {(e.situacao === 'foi' || e.situacao === 'incerto') && <Faixa tom="warn">{e.texto}</Faixa>}
      <BlocoDoPin p={p} id="gorjeta-pin" oQue="Mandar a planilha" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

export function PerguntarAContabilidade({ q, voltarPara, aoFechar, aoMandar }: { q: QualPergunta; voltarPara: string; aoFechar: () => void; aoMandar: () => void }) {
  return (
    <RecadoPelaPorta
      porta={{ qual: q, ler: () => apiGorjeta.recado(q), mandar: (c) => apiGorjeta.mandarRecado({ ...q, ...c }) }}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoMandar={aoMandar}
    />
  );
}

'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Chave } from '@/components/ui/chave';

// "PERGUNTAR SE PODE GUARDAR O RESUMO DOS PEDIDOS" (pedido do dono de 30/12/2026; mig 665): nasce desligado. Grava na hora, à parte do
// "Salvar" da aba, no mesmo cadastro dos outros cartões (robo_config). O texto e os botões vêm do servidor, que é quem manda a
// mensagem (`perfil-cliente/pergunta-do-perfil.ts`); quem recebe está em `whatsapp/pergunta-do-perfil.processor.ts`.
type Ajuste = {
  ligada: boolean;
  texto: string;
  opcoes: string[];
  /** A regra "o perfil só abre depois do aviso" ligada na instalação: sem ela, não há o que perguntar. */
  regra: boolean;
  /** O módulo "Perfil do cliente". `null` = não deu para ler. */
  modulo: boolean | null;
  perguntados: number | null;
  concordaram: number | null;
  naoQuiseram: number | null;
};

const NOME = 'Perguntar se pode guardar o resumo dos pedidos';

/** Por que a pergunta não sai, mesmo ligada. */
function oQueFalta(a: Ajuste, oficial: boolean): string {
  if (!oficial) return 'Disponível só com o WhatsApp oficial da loja.';
  if (a.modulo === false) return 'O módulo "Perfil do cliente" está desligado. Sem ele, a pergunta não sai.';
  if (!a.regra) return 'Nesta instalação o perfil já abre sem a pergunta, então ela não sai.';
  return '';
}

export function PerguntaDoPerfil({ pode, loja }: { pode: boolean; loja: any }) {
  const [ajuste, setAjuste] = useState<Ajuste | null>(null);
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const receber = (r: any) => {
    if (!r?.perguntaPerfil) throw new Error('O servidor ainda não tem este ajuste.');
    setAjuste(r.perguntaPerfil);
  };
  useEffect(() => {
    api
      .whatsappRoboConfig()
      .then(receber)
      .catch((e) => setErro(e instanceof Error && e.message ? e.message : 'Não foi possível ler o ajuste.'));
  }, []);
  async function gravar(v: boolean) {
    setGravando(true);
    try {
      receber(await api.whatsappPerguntaPerfilSalvar(v));
      toast.success(v ? 'Pergunta ligada. Ela sai nos próximos pedidos do cardápio.' : 'Pergunta desligada.');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não foi possível salvar.');
    } finally {
      setGravando(false);
    }
  }
  const oficial = loja?.provedor === 'cloud';
  const falta = ajuste ? oQueFalta(ajuste, oficial) : '';
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-pergunta-do-perfil>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 flex-1 basis-60 text-xs font-semibold">{NOME}</span>
        {ajuste && <Chave rotulo={NOME} ligada={ajuste.ligada} ocupada={!pode || gravando || (!!falta && !ajuste.ligada)} aoMudar={gravar} />}
      </div>
      {erro ? (
        <p className="text-xs text-destructive">{erro}</p>
      ) : !ajuste ? (
        <p className="text-xs text-muted-foreground">Carregando…</p>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        O perfil do cliente (o que ele pede, em que dias e horários, quanto gasta) só abre depois que ele é avisado. Com este
        ajuste, quem pede pelo cardápio recebe UMA mensagem minutos depois de a loja aceitar o pedido, com dois botões. Quem
        toca em &quot;Concordo&quot; ganha o perfil, feito também com os pedidos antigos. Quem toca em &quot;Não quero&quot; não
        é analisado, e o pedido segue igual. Sem resposta, a pergunta volta uma vez, em outro pedido, depois de 7 dias.
      </p>
      <p className="text-[11px] text-muted-foreground">
        Só sai se o cliente falou com a loja nas últimas 24 h e sem ninguém da equipe na conversa. Cada mensagem é cobrada pela
        Meta como atendimento. Concordar com o perfil não libera ofertas: para receber campanha, o cliente aceita à parte.
      </p>
      {falta && <p className="text-[11px] font-semibold text-foreground">{falta}</p>}
      {ajuste && (
        <details className="rounded-md bg-muted/40 px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold">Ver a mensagem que o cliente recebe</summary>
          <p className="mt-2 whitespace-pre-wrap break-words text-xs">{ajuste.texto.replace(/\*/g, '')}</p>
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Botões da mensagem">
            {ajuste.opcoes.map((o) => (
              <li key={o} className="rounded-md border border-border bg-card px-3 py-1 text-xs font-semibold">
                {o}
              </li>
            ))}
          </ul>
        </details>
      )}
      {ajuste && ajuste.perguntados != null && (ajuste.ligada || ajuste.perguntados > 0) && (
        <p className="text-xs" role="status">
          Perguntados nos últimos 90 dias: <strong>{ajuste.perguntados}</strong> · Concordaram: <strong>{ajuste.concordaram ?? 0}</strong> · Não
          quiseram: <strong>{ajuste.naoQuiseram ?? 0}</strong>
        </p>
      )}
    </div>
  );
}

'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSobra } from '@/lib/api-o-lixo';
import { comoEstaAPergunta, DA_RESPOSTA, depoisDeResponder, faltamResponder, PEDE_RELER_O_LIXO, qualDia, respostaDita, type FimDaSobra, type ItemDaSobra, type SobraDaLoja } from '@/lib/o-lixo';
import { emQueUnidade, noCampo, quantidade, quantidadeEscrita } from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Bloco } from '@/components/conciliacao/quadro';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { ImageUpload } from '@/components/ui/image-upload';
import { Input } from '@/components/ui/input';
import { Selo, texto2 } from '@/components/ui/lista';

// "O QUE SOBROU HOJE?" (QP-9): no alto de Estoque › Desperdício, perto de a loja fechar, item por item, com o palpite preenchido e um toque em cada
// um. "Foi para o lixo" baixa o estoque pela mesma porta do Desperdício. "Não sobrou nada" também é um registro: dia sem registro não é dia sem
// lixo. Na nuvem e no computador do Regem na loja, com o ajuste da empresa.

export function SobraDeHoje({ lojas, aoMudar, aoAnotarOutro }: { lojas: readonly SobraDaLoja[]; aoMudar: (baixou: boolean) => void; aoAnotarOutro: () => void }) {
  if (!lojas.length) return null;
  return (
    <div className="space-y-4">
      {lojas.map((s) => (
        <PerguntaDaLoja key={`${s.loja}-${s.dia}`} s={s} varias={lojas.length > 1} aoMudar={aoMudar} aoAnotarOutro={aoAnotarOutro} />
      ))}
    </div>
  );
}

function PerguntaDaLoja({ s, varias, aoMudar, aoAnotarOutro }: { s: SobraDaLoja; varias: boolean; aoMudar: (baixou: boolean) => void; aoAnotarOutro: () => void }) {
  const id = useId();
  // Fora da hora, e depois de respondida, fica fechada: quem quiser abre. Na hora, abre sozinha.
  const [escolheu, setEscolheu] = useState<boolean | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const irPara = useLevarOFoco();
  const aberta = escolheu ?? (s.agora && !s.respondida);
  const faltam = faltamResponder(s);

  const mandar = async (chamar: () => Promise<unknown>, feito: string, baixou: boolean): Promise<boolean> => {
    if (ocupado) return false;
    setOcupado(true);
    setErro('');
    try {
      await chamar();
      toast.success(feito);
      aoMudar(baixou);
      irPara(id, true);
      return true;
    } catch (e) {
      const naoDeu = 'Não consegui anotar agora. Tente de novo: o que já foi anotado não se repete.';
      setErro(e instanceof ApiError && e.status === 0 ? naoDeu : handleApiError(e, naoDeu));
      if (e instanceof ApiError && e.code && PEDE_RELER_O_LIXO.has(e.code)) aoMudar(false);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Bloco titulo={varias ? `O que sobrou hoje? ${s.nome}` : 'O que sobrou hoje?'}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p id={id} tabIndex={-1} className="min-w-0 flex-1 basis-60 break-words text-sm outline-none">
          <span className="font-semibold">{qualDia(s)}.</span> {comoEstaAPergunta(s)}
        </p>
        <Button type="button" size="sm" variant={aberta || s.respondida ? 'outline' : 'default'} className={BOTAO_DO_PE} aria-expanded={aberta} onClick={() => setEscolheu(!aberta)}>
          {aberta ? 'Fechar' : s.respondida ? 'Ver o que foi anotado' : 'Anotar o que sobrou'}
        </Button>
      </div>
      {erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">
          {erro}
        </p>
      )}
      {aberta && (
        <div className="space-y-3">
          {s.itens.length > 0 ? (
            <ul className="divide-y divide-border">
              {s.itens.map((i) => (
                <LinhaDoItem
                  key={i.item}
                  i={i}
                  ocupado={ocupado}
                  // Depois de "não sobrou nada", o item sem resposta já está respondido.
                  fechado={s.nada}
                  aoResponder={(fim, quanto, foto) => mandar(() => apiSobra.responder({ loja: s.loja, dia: s.dia, item: i.item, fim, quanto, foto }), depoisDeResponder[fim], fim === 'lixo')}
                />
              ))}
            </ul>
          ) : (
            <p className="break-words text-sm">Entra aqui o que a loja preparou hoje pelas ordens de produção. O que sobrou de outra coisa, anote em "Anotar outro produto".</p>
          )}
          <div className="flex flex-wrap gap-2">
            {!s.respondida && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => void mandar(() => apiSobra.nada(s.loja, s.dia), 'Anotado: não sobrou.', false)}>
                {s.itens.length > 0 && faltam < s.itens.length ? 'Não sobrou mais nada' : 'Não sobrou nada'}
              </Button>
            )}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoAnotarOutro}>
              Anotar outro produto
            </Button>
          </div>
          <Dica>O palpite é o que foi feito menos o que saiu. Se não for isso, mude o número.</Dica>
        </div>
      )}
    </Bloco>
  );
}

function LinhaDoItem({ i, ocupado, fechado, aoResponder }: { i: ItemDaSobra; ocupado: boolean; fechado: boolean; aoResponder: (fim: FimDaSobra, quanto?: number, foto?: string) => Promise<boolean> }) {
  const id = useId();
  const [texto, setTexto] = useState<string | null>(null);
  const [foto, setFoto] = useState('');
  const [comFoto, setComFoto] = useState(false);
  const [mudando, setMudando] = useState(false);
  const r = i.resposta;
  const valor = texto ?? noCampo(r?.quanto ?? i.palpite);
  const lida = quantidadeEscrita(valor, i.unidade, true);
  const erro = 'erro' in lida && valor.trim() ? lida.erro : undefined;
  const sobrou = 'valor' in lida && lida.valor > 0 ? lida.valor : null;
  // Pela conta não sobrou nada, e a pessoa não disse o contrário: o botão da vez é o "Não sobrou".
  const palpitouNada = !erro && sobrou === null;
  const respondido = (r !== null || fechado) && !mudando;
  const responder = async (fim: FimDaSobra) => {
    if (await aoResponder(fim, fim === 'nada' ? undefined : (sobrou ?? undefined), fim === 'lixo' && foto ? foto : undefined)) {
      setMudando(false);
      setTexto(null);
      setFoto('');
      setComFoto(false);
    }
  };
  return (
    <li className="space-y-2 py-3 text-sm first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <b className="block break-words">{i.nome}</b>
          <span className={`block text-xs ${texto2}`}>Feito hoje: {quantidade(i.preparado, i.unidade)}</span>
        </div>
        {respondido ? (
          <span className="flex flex-wrap items-center gap-2">
            <Selo quebrar tom={DA_RESPOSTA[r?.fim ?? 'nada'].tom}>{r ? respostaDita(r, i.unidade) : DA_RESPOSTA.nada.nome}</Selo>
            {/* O que foi para o lixo já saiu do estoque: voltar atrás é um acerto no produto. */}
            {r?.fim !== 'lixo' && (
              <Button type="button" size="sm" variant="outline" disabled={ocupado} aria-label={`Mudar: ${i.nome}`} onClick={() => setMudando(true)}>
                Mudar
              </Button>
            )}
          </span>
        ) : (
          <span className="flex flex-none items-center gap-2">
            <Input
              id={id}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="w-24 text-right font-mono"
              aria-label={`Quanto sobrou de ${i.nome}, em ${emQueUnidade(i.unidade)}`}
              aria-invalid={erro ? true : undefined}
              aria-describedby={erro ? `${id}-erro` : undefined}
              value={valor}
              onChange={(e) => setTexto(e.target.value)}
            />
            <span>{emQueUnidade(i.unidade)}</span>
          </span>
        )}
      </div>
      {!respondido && (
        <>
          {erro && (
            <p id={`${id}-erro`} className="break-words text-xs font-semibold text-destructive">
              {erro}
            </p>
          )}
          <div role="group" aria-label={`O que foi feito com o que sobrou de ${i.nome}`} className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={palpitouNada ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={ocupado || sobrou === null} onClick={() => void responder('guardado')}>
              Guardei com etiqueta
            </Button>
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={ocupado || sobrou === null} onClick={() => void responder('lixo')}>
              Foi para o lixo
            </Button>
            <Button type="button" size="sm" variant={palpitouNada ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={ocupado} onClick={() => void responder('nada')}>
              Não sobrou
            </Button>
            {!comFoto && (
              <Button type="button" size="sm" variant="ghost" className={BOTAO_DO_PE} disabled={ocupado} aria-label={`Juntar uma foto: ${i.nome}`} onClick={() => setComFoto(true)}>
                Foto (opcional)
              </Button>
            )}
          </div>
          {comFoto && (
            <div className="space-y-1">
              <ImageUpload value={foto} onChange={setFoto} alt={`Foto do que sobrou: ${i.nome}`} />
              <Dica>A foto vai só com o que foi para o lixo.</Dica>
            </div>
          )}
        </>
      )}
    </li>
  );
}

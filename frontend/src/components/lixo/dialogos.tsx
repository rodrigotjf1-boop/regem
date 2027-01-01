'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { apiLixo } from '@/lib/api-o-lixo';
import { diaBr, emReais } from '@/lib/conciliacao';
import { PEDE_RELER_O_LIXO, quandoVence, quantosPratos, type LoteVencendo, type Proposta } from '@/lib/o-lixo';
import { quantidade, quantoVai } from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Quadro } from '@/components/cozinha/pecas';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Dica, Linha, Linhas, useEnvio } from '@/components/preparo/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';

// OS DIÁLOGOS DO LIXO: testar fazer menos, contar o que aconteceu, avisar a cozinha de um lote e achar o prato que leva o que vai sobrar. Nenhum
// deles muda preço nem fala com cliente, e a porta confere tudo de novo com a conta daquela hora.

type DoDialogo = { aoMudar: () => void; aoFechar: () => void };
export type DoItem = { loja: string; item: string; nome: string };

export function Testar({ de, proposta: p, aoMudar, aoFechar }: DoDialogo & { de: DoItem; proposta: Proposta }) {
  const { enviando, erro, mandar } = useEnvio({
    falha: 'Não consegui guardar o teste agora. Tente de novo.', aoMudar, aoFechar, releia: PEDE_RELER_O_LIXO,
    // A conta mudou enquanto a pessoa lia: a gaveta relê, e a proposta de agora aparece aqui mesmo.
    perguntou: (e) => {
      if (e.code !== 'A_CONTA_MUDOU') return null;
      aoMudar();
      return e.message;
    },
  });
  return (
    <Quadro
      titulo="Testar a mudança"
      botao={`Testar por ${p.datas.length} semanas`}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar(() => apiLixo.testar(de.loja, de.item, p.menos), () => void toast.success('Mudança em teste. A lista do preparo já conta com ela.'))}
    >
      <p className="break-words">
        <b>{de.nome}.</b> {p.dita}
      </p>
      {p.evitaCentavos !== null && <p className="break-words">Evita {emReais(p.evitaCentavos)} em 4 semanas.</p>}
      <Dica>Depois da terceira, mostro quanto deixou de ir para o lixo e se faltou. Você volta como era quando quiser.</Dica>
    </Quadro>
  );
}

const TEXTO_MAXIMO = 200;
/** O que a pessoa escreve fica na tela, e cala o aviso deste item por 30 dias. */
export function JaSeiOMotivo({ de, hoje, aoMudar, aoFechar }: DoDialogo & { de: DoItem; hoje: string }) {
  const id = useId();
  const [texto, setTexto] = useState('');
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui guardar agora. Tente de novo.', aoMudar, aoFechar, releia: PEDE_RELER_O_LIXO });
  return (
    <Quadro
      titulo="Já sei o motivo"
      botao="Salvar"
      pronto={texto.trim().length >= 3}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar(() => apiLixo.seiOMotivo(de.loja, de.item, texto.trim()), (r) => void toast.success(`Anotado. Paro de avisar deste item até ${diaBr(r.ate, hoje)}.`))}
    >
      <p className="break-words font-semibold">{de.nome}</p>
      <Campo id={id} rotulo="O que aconteceu" dica="Fale do que houve, e não de quem foi. Ex.: a câmara fria ficou aberta na entrega.">
        <textarea id={id} rows={3} maxLength={TEXTO_MAXIMO} data-foco-inicial value={texto} onChange={(e) => setTexto(e.target.value)} className={AREA_DE_TEXTO} {...ligado(id, { dica: true })} />
      </Campo>
      <Dica>Paro de avisar deste item por 30 dias. O que for para o lixo continua na conta.</Dica>
    </Quadro>
  );
}

const deQual = (l: LoteVencendo): string => `${l.codigo ? `lote ${l.codigo}` : 'o lote que já tem'}, ${quantidade(l.resta, l.unidade)}`;
/** O recado à cozinha. No que a loja faz, a lista do preparo para de pedir mais enquanto o lote não acabar. */
export function UsarPrimeiro({ lote: l, hoje, aoMudar, aoFechar }: DoDialogo & { lote: LoteVencendo; hoje: string }) {
  const id = useId();
  const [naoPreparar, setNaoPreparar] = useState(l.preparado);
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui avisar a cozinha agora. Tente de novo.', aoMudar, aoFechar, releia: PEDE_RELER_O_LIXO });
  return (
    <Quadro
      titulo="Usar primeiro"
      botao="Avisar a cozinha"
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void mandar(
          () => apiLixo.usarPrimeiro(l.loja, l.id, l.preparado && naoPreparar, true),
          (r) => {
            if (r.avisou) toast.success('A cozinha já sabe.');
            else toast.info('Ficou marcado, mas o recado não chegou à tela da cozinha. Avise quem está lá.', 9000);
          },
        )
      }
    >
      <p className="break-words">
        A cozinha vê este lote no topo até acabar: <b>{l.nome}</b>, {deQual(l)}, até {diaBr(l.validade, hoje)}.
      </p>
      {l.sobra !== null && (
        <p className="break-words">
          No ritmo de hoje, {l.sobra === 1 ? 'deve' : 'devem'} sobrar {quantidade(l.sobra, l.unidade)}. Se ainda sobrar, dá para fazer um prato do dia ou doar.
        </p>
      )}
      {l.preparado && (
        <Marca id={id} marcada={naoPreparar} aoMudar={setNaoPreparar}>
          Não preparar mais enquanto ele não acabar
        </Marca>
      )}
      <Dica>Depois da data da etiqueta, vai para o lixo.</Dica>
    </Quadro>
  );
}

/** Os pratos do cardápio que levam o que vai sobrar. O preço e a promoção são de quem decide, em Cadastros › Cardápio. */
export function PratoDoDia({ lote: l, hoje, aoFechar }: { lote: LoteVencendo; hoje: string; aoFechar: () => void }) {
  const { l: lido, carregar } = useLeitura(() => apiLixo.pratos(l.loja, l.item), 0, 'Não consegui ver os pratos que levam este produto agora.');
  const pratos = lido.tipo === 'ok' ? (lido.v.pratos ?? []) : [];
  return (
    <Dialogo
      titulo="Prato do dia"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          {lido.tipo === 'ok' && !pratos.length && (
            <Link href="/produtos" className={cn(buttonVariants(), BOTAO_DO_PE)}>
              Abrir o cardápio
            </Link>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          <b>{l.nome}</b>: {l.sobra === null ? `restam ${quantidade(l.resta, l.unidade)}` : `${l.sobra === 1 ? 'deve' : 'devem'} sobrar ${quantidade(l.sobra, l.unidade)}`}. Vence {quandoVence(l.faltam)}, {diaBr(l.validade, hoje)}.
        </p>
        {lido.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Procurando os pratos
            </p>
            <SkeletonList rows={3} />
          </div>
        )}
        {lido.tipo === 'erro' && <Falhou msg={lido.msg} tentar={carregar} />}
        {lido.tipo === 'ok' &&
          (pratos.length ? (
            <Linhas>
              {pratos.map((p) => {
                const n = quantosPratos(l, p.quanto);
                return (
                  <Linha key={`${p.produto}|${p.variacao ?? ''}`} titulo={p.nome} texto={n ? `Dá para ${n} ${n === 1 ? 'prato' : 'pratos'} de ${quantoVai(p.quanto, l.unidade)}.` : `Leva ${quantoVai(p.quanto, l.unidade)}: não dá para um prato inteiro.`}>
                    <Link href={`/produtos?produto=${encodeURIComponent(p.produto)}`} aria-label={`Abrir no cardápio: ${p.nome}`} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), BOTAO_DO_PE)}>
                      Abrir no cardápio
                    </Link>
                  </Linha>
                );
              })}
            </Linhas>
          ) : (
            <p className="break-words">Nenhum prato do cardápio leva este produto, pela ficha técnica.</p>
          ))}
        <Dica>Nada muda de preço sozinho. No cardápio, você escolhe o prato, o preço e se entra em promoção.</Dica>
      </div>
    </Dialogo>
  );
}

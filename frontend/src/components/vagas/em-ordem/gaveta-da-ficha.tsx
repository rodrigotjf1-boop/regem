'use client';

import { useState } from 'react';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';
import { emPedacos, topoDaFicha, type FichaAberta, type FichaNaTela, type VagaNaTela } from '@/lib/vagas-em-ordem';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/marketing/teto/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { FichaCandidato } from '@/components/vagas/loja/ficha-candidato';
import { ConvidarParaAEntrevista, MandarOConvite, Responder } from './convidar';
import { ID_DA_LISTA, SeloDaFicha } from './lista-das-fichas';

// A GAVETA DA FICHA: o que ela pede agora, a conta da ordem linha por linha, o que a pessoa escreveu e o que nunca conta. Convidar e responder abrem por
// cima. Aprovar e recusar continuam na ficha inteira, com o PIN: nada aqui decide sobre ninguém.

export const ID_DA_GAVETA = 'vagas-em-ordem-gaveta';
type Aberto = 'convidar' | 'mudar' | 'mandar' | 'responder' | 'inteira';

export function GavetaDaFicha({ ficha, vaga, nomesDasFuncoes, aoFechar, aoMudou, aoAbrirHorarios }: {
  /** A linha da lista: a gaveta abre com o nome dela, antes de ler o resto. */
  ficha: FichaNaTela;
  vaga: VagaNaTela;
  nomesDasFuncoes: Record<string, string>;
  aoFechar: () => void;
  /** Alguma coisa mudou: a parte lê de novo. */
  aoMudou: () => void;
  aoAbrirHorarios: () => void;
}) {
  const { l, carregar } = useLeitura(() => apiVagasEmOrdem.ficha(ficha.id, vaga.id), 0, 'Não consegui abrir esta ficha agora.');
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const f = l.tipo === 'ok' ? l.v : null;
  const fechar = () => setAberto(null);
  const reler = () => {
    fechar();
    carregar();
    aoMudou();
  };
  const comum = { aoFechar: fechar, aoFeito: reler, aoReler: reler, voltarPara: ID_DA_GAVETA };
  // O convite lê os horários ao abrir: ele fecha, e quem convida toca de novo com os horários novos.
  const abrirHorarios = () => {
    fechar();
    aoAbrirHorarios();
  };
  return (
    <>
      <Gaveta titulo={f?.nome ?? ficha.nome} aoFechar={aoFechar} voltarPara={ID_DA_LISTA} rodape={f && <OPe f={f} aoAbrir={setAberto} />}>
        <div id={ID_DA_GAVETA} tabIndex={-1} className="space-y-4 text-sm outline-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`min-w-0 break-words ${texto2}`}>
              {ficha.vaga}, {ficha.loja}
            </p>
            <SeloDaFicha f={f ?? ficha} />
          </div>
          {l.tipo === 'lendo' && (
            <div aria-busy="true">
              <p className="sr-only" role="status">
                Carregando a ficha
              </p>
              <SkeletonList rows={4} />
            </div>
          )}
          {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
          {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
          {f && <AFicha f={f} />}
        </div>
      </Gaveta>
      {f && (aberto === 'convidar' || aberto === 'mudar') && (
        <ConvidarParaAEntrevista {...comum} vaga={vaga} quem={[{ id: f.id, nome: f.nome, experiencia: f.experiencia }]} mudar={aberto === 'mudar'} aoAbrirHorarios={abrirHorarios} />
      )}
      {f?.convite && aberto === 'mandar' && <MandarOConvite conviteId={f.convite.id} nome={f.nome} aoFechar={fechar} aoFeito={reler} voltarPara={ID_DA_GAVETA} />}
      {f && aberto === 'responder' && <Responder {...comum} vagaId={vaga.id} candidatoId={f.id} nome={f.nome} texto={f.resposta} />}
      {aberto === 'inteira' && (
        <FichaCandidato
          id={ficha.id}
          nomesDasFuncoes={nomesDasFuncoes}
          aoFechar={reler}
          aoMudar={aoMudou}
          aoApagar={() => {
            aoMudou();
            aoFechar();
          }}
        />
      )}
    </>
  );
}

function OPe({ f, aoAbrir }: { f: FichaAberta; aoAbrir: (a: Aberto) => void }) {
  const botao = (rotulo: string, a: Aberto, principal = false) => (
    <Button type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => aoAbrir(a)}>
      {rotulo}
    </Button>
  );
  const inteira = botao('Ver a ficha inteira', 'inteira');
  // Quem pediu para não receber mensagens não recebe nenhuma daqui.
  if (f.saiuDasMensagens) return inteira;
  const responder = (principal = false) => botao('Responder', 'responder', principal);
  if (!f.podeConvidar)
    return (
      <>
        {inteira}
        {responder(true)}
      </>
    );
  const principal = f.andamento === 'entrevista'
    ? botao('Mudar o horário', 'mudar', true)
    : f.convite?.porMandar && f.andamento === 'por_mandar'
      ? botao('Mandar o convite', 'mandar', true)
      : f.andamento !== 'convidada' && botao('Convidar', 'convidar', true);
  return (
    <>
      {inteira}
      {responder(!principal)}
      {principal}
    </>
  );
}

function AFicha({ f }: { f: FichaAberta }) {
  const topo = topoDaFicha(f);
  return (
    <>
      <Faixa tom={topo.tom} titulo={topo.titulo}>
        {topo.texto}
      </Faixa>
      {f.marcada && (
        <Faixa tom="aviso" titulo="Tem um texto escrito para a IA">
          Ele não muda nada na ordem. Fica aqui para você ver.
        </Faixa>
      )}
      {f.saiuDasMensagens && (
        <Faixa tom="aviso" titulo="Pediu para não receber mensagens">
          Ligue para a pessoa. O telefone está na ficha inteira.
        </Faixa>
      )}
      {f.pediuPessoa && (
        <Faixa tom="aviso" titulo="Pediu para falar com uma pessoa">
          Ninguém respondeu ainda.
        </Faixa>
      )}
      {f.convite?.lembreteAMao && (
        <Faixa tom="aviso" titulo="Falta lembrar da entrevista">
          O número da loja não pôde mandar o lembrete. Toque em &quot;Responder&quot;: a mensagem já vai escrita.
        </Faixa>
      )}
      <Secao titulo="Por que está nesta ordem">
        {f.entraNaOrdem ? <AConta f={f} /> : <p>Não entra na ordem desta vaga.</p>}
      </Secao>
      {f.escreveu.length > 0 && (
        <Secao titulo="O que a pessoa escreveu">
          <dl className="space-y-3">
            {f.escreveu.map((p, i) => (
              <div key={`${i}-${p.onde}`} className="rounded-lg border border-border bg-secondary p-3">
                <dt className={`break-words text-xs font-bold ${texto2}`}>{p.onde}</dt>
                <dd className="m-0 whitespace-pre-line break-words">
                  {emPedacos(p.texto, p.marcas).map((x, k) =>
                    x.marcado ? (
                      <mark key={k} className="rounded bg-warn/30 px-0.5 font-semibold text-foreground">
                        {x.texto}
                      </mark>
                    ) : (
                      <span key={k}>{x.texto}</span>
                    ),
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Secao>
      )}
      <Secao titulo="O que nunca conta">
        <p>Sexo, idade, raça, estado civil, filhos, deficiência, foto, bairro e saúde.</p>
        <Dica>Quem aprova ou recusa é uma pessoa, depois da conversa, na ficha inteira. Decisão tomada só por máquina, o candidato pode contestar.</Dica>
      </Secao>
    </>
  );
}

/** A conta, linha por linha. Uma lista, e não uma tabela: cabe em qualquer largura sem partir a palavra. */
function AConta({ f }: { f: FichaAberta }) {
  return (
    <>
      <ul className="divide-y divide-border" aria-label="A conta da ordem">
        {f.porque.map((p) => (
          <li key={p.oque} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 first:pt-0">
            <span className="min-w-0 flex-1 basis-44">
              <b className="block break-words">{p.oque}</b>
              <span className="block break-words">{p.resposta}</span>
            </span>
            <span className="whitespace-nowrap font-mono">
              {p.pontos} de {p.de}
            </span>
          </li>
        ))}
      </ul>
      <p>
        Total:{' '}
        <b className="whitespace-nowrap">
          {f.nota} de {f.de}
        </b>
        . Empatou, vem primeiro quem chegou antes.
      </p>
    </>
  );
}

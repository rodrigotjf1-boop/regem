'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import { SITUACOES_DO_SOZINHO, quantoSaiu, quantoSaiuHoje, seloDoSozinho, vezesDitas, type LinhaSozinha, type TelaDoSozinho, type TipoDoSozinho } from '@/lib/autorizacoes';
import { emReais } from '@/lib/conciliacao';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Valor } from '@/components/lucro/pecas';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, Vazio, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Barra, Dica, IrPara, Linhas } from './pecas';

// "O QUE JÁ SAI SOZINHO" (SQ-11), só leitura: o que a loja já deixa sair por ajuste, com quanto saiu e o limite. Nenhum ajuste muda daqui. O que
// ninguém registra diz "Ainda não conto", nunca zero.

const TITULO = 'sozinho-titulo';

export function JaSaiSozinho({ vez }: { vez: number }) {
  const { l, carregar } = useLeitura(apiAutorizacoes.sozinho, vez, 'Não consegui somar o mês agora. Os ajustes continuam como estão.');
  const [aberta, setAberta] = useState<string | null>(null);
  const t = l.tipo === 'ok' ? l.v : null;
  const linha = t?.linhas.find((x) => x.id === aberta);
  return (
    <div className="space-y-5">
      <p className={`max-w-3xl text-sm ${texto2}`}>Antes das autorizações, a loja já deixava muita coisa sair por ajuste. Aqui está tudo num lugar só, com quanto saiu no mês e o limite de cada uma.</p>
      {l.tipo === 'lendo' ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Somando o mês
          </p>
          <SkeletonList rows={4} />
        </div>
      ) : l.tipo === 'erro' ? (
        <Bloco titulo="O que já sai sozinho">
          <Falhou msg={l.msg} tentar={carregar} />
        </Bloco>
      ) : (
        <>
          {l.velha && <Faixa tom="aviso" titulo={l.velha} />}
          {l.v.linhas
            .filter((x) => x.cheio)
            .map((x) => (
              <Faixa key={x.id} tom="aviso" titulo={`${x.nome}: ${minuscula(x.cheio!.titulo)}`}>
                {x.cheio!.texto}
              </Faixa>
            ))}
          <Resumo t={l.v} />
          <ALista t={l.v} aoAbrir={setAberta} />
        </>
      )}
      {t && linha && <GavetaDoQueSai t={t} x={linha} aoFechar={() => setAberta(null)} />}
    </div>
  );
}
const minuscula = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Resumo({ t }: { t: TelaDoSozinho }) {
  const vezes = (n: number | null) => (n === null ? 'Não consegui contar agora' : vezesDitas(n));
  const dinheiro = t.linhas.filter((x) => x.tipo === 'dinheiro');
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Bloco titulo={`Em ${t.mes}, sem perguntar`}>
        <Pares>
          <Par rotulo="Falou com o cliente">{vezes(t.soma.cliente)}</Par>
          <Par rotulo="Mexeu com dinheiro">{vezes(t.soma.dinheiro)}</Par>
          <Par rotulo="Mexeu na nota fiscal">{vezes(t.soma.nota)}</Par>
          <Par rotulo="Com autorização assinada">{vezesDitas(t.soma.assinada)}</Par>
        </Pares>
        <Dica>Os três primeiros são ajustes da loja. Cada um tem o seu limite.</Dica>
        {t.soma.semContar.length > 0 && <Dica>Ficou fora da soma: {t.soma.semContar.join(', ')}.</Dica>}
      </Bloco>
      {(dinheiro.length > 0 || t.boleto) && (
        <Bloco titulo="O que mexe com dinheiro">
          <Linhas>
            {dinheiro.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-56">
                  <b className="block break-words">{x.nome}</b>
                  {x.mes === null ? quantoSaiu(x, null) : vezesDitas(x.mes)}
                  {!!x.centavos && (
                    <>
                      , <Valor>{emReais(x.centavos)}</Valor> de volta
                    </>
                  )}
                </div>
                {x.cheio ? <Selo tom="critico">No limite</Selo> : x.hoje !== null && x.de ? <Selo>{`${x.hoje} de ${x.de} hoje`}</Selo> : null}
              </li>
            ))}
            {t.boleto && (
              <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-56">
                  <b className="block break-words">{t.boleto.nome}</b>
                  {vezesDitas(t.boleto.vezes)}
                  {t.boleto.vezes > 0 && (
                    <>
                      , <Valor>{emReais(t.boleto.centavos)}</Valor>
                    </>
                  )}
                  . Nada é pago
                </div>
                <Selo tom="ok">Com autorização</Selo>
              </li>
            )}
          </Linhas>
        </Bloco>
      )}
    </div>
  );
}

function ALista({ t, aoAbrir }: { t: TelaDoSozinho; aoAbrir: (id: string) => void }) {
  const [tipo, setTipo] = useState<TipoDoSozinho | null>(null);
  const [busca, setBusca] = useState('');
  const procura = semAcento(busca.trim());
  const base = t.linhas.filter((x) => !procura || semAcento(x.nome).includes(procura));
  const opcoes = SITUACOES_DO_SOZINHO.filter((s) => s.tipo === tipo || t.linhas.some((x) => x.tipo === s.tipo)).map((s) => ({ tipo: s.tipo, rotulo: s.rotulo, n: base.filter((x) => x.tipo === s.tipo).length }));
  const linhas = tipo ? base.filter((x) => x.tipo === tipo) : base;
  const colunas: Coluna<LinhaSozinha>[] = [
    { titulo: 'O que sai', classe: 'min-w-56', celula: (x) => <NomeComApoio nome={x.nome} apoio={x.limite} /> },
    { titulo: maiuscula(`em ${t.mes}`), classe: 'min-w-24', celula: (x) => <span className="break-words">{quantoSaiu(x, x.mes)}</span> },
    {
      titulo: 'Hoje', classe: 'min-w-24',
      celula: (x) => (
        <span className="inline-block min-w-0 break-words">
          {quantoSaiuHoje(x)}
          {x.hoje !== null && !!x.de && <Barra gasto={x.hoje} teto={x.de} />}
        </span>
      ),
    },
    {
      titulo: 'Tipo', classe: 'min-w-32',
      celula: (x) => {
        const s = seloDoSozinho(x);
        return (
          <Selo tom={s.tom} quebrar>
            {s.dito}
          </Selo>
        );
      },
    },
  ];
  return (
    <section aria-labelledby={TITULO} className="space-y-3">
      <TituloLista id={TITULO} titulo="Por ajuste da loja" total={t.linhas.length} mostrando={linhas.length} um="coisa" varios="coisas" extra={t.onde} />
      {t.linhas.length === 0 ? (
        <Vazio>Nada sai sozinho por ajuste da loja.</Vazio>
      ) : (
        <>
          <SituacoesContadas nome="Tipo" todas={{ rotulo: 'Tudo', n: base.length }} opcoes={opcoes} valor={opcoes.findIndex((o) => o.tipo === tipo)} aoMudar={(i) => setTipo(i < 0 ? null : opcoes[i].tipo)} />
          <Filtros>
            <FiltroBusca id="sozinho-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
          </Filtros>
          {linhas.length === 0 ? (
            <Vazio
              aoLimpar={() => {
                setTipo(null);
                setBusca('');
              }}
            />
          ) : (
            <ListaDados
              legenda="O que já sai sozinho por ajuste da loja, com quanto saiu e o limite"
              linhas={linhas}
              chave={(x) => x.id}
              nome={(x) => x.nome}
              colunas={colunas}
              acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (x) => aoAbrir(x.id) }]}
            />
          )}
        </>
      )}
    </section>
  );
}

function GavetaDoQueSai({ t, x, aoFechar }: { t: TelaDoSozinho; x: LinhaSozinha; aoFechar: () => void }) {
  return (
    <Gaveta titulo={x.nome} aoFechar={aoFechar} voltarPara={TITULO} rodape={x.abrir ? <IrPara rota={x.abrir} principal>Abrir o ajuste</IrPara> : undefined}>
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>{t.onde}</p>
        {x.cheio ? (
          <Faixa tom="aviso" titulo={x.cheio.titulo}>
            {x.cheio.texto}
          </Faixa>
        ) : (
          <Faixa tom={x.ligado ? 'ok' : 'neutro'} titulo={x.ligado ? 'Ligado' : 'Desligado agora'}>
            {x.faz}
          </Faixa>
        )}
        <Secao titulo="O limite">
          <p className="break-words text-sm">{x.regra}</p>
        </Secao>
        <Secao titulo="Quanto saiu">
          <Pares>
            <Par rotulo="Hoje">
              {quantoSaiuHoje(x)}
              {x.hoje !== null && !!x.de && <Barra gasto={x.hoje} teto={x.de} />}
            </Par>
            <Par rotulo={maiuscula(`em ${t.mes}`)}>{quantoSaiu(x, x.mes)}</Par>
            {x.centavos !== null && (
              <Par rotulo={`Voltou aos clientes em ${t.mes}`}>
                <Valor>{emReais(x.centavos)}</Valor>
              </Par>
            )}
          </Pares>
        </Secao>
        <Secao titulo="Onde muda">
          <p className="break-words text-sm">{x.onde}.</p>
        </Secao>
      </div>
    </Gaveta>
  );
}


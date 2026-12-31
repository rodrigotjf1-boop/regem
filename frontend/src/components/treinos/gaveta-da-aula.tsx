'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { AFaixa } from '@/components/salao/pecas';
import { CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { apiTreino } from '@/lib/api-treino-equipe';
import { toast } from '@/lib/toast';
import { DE_QUEM_RECEBE, esperaVoce, ONDE_SE_ESCREVE, topoDaAula, type AulaNaGaveta as Aula, type TextoDaAula } from '@/lib/treino-equipe';
import { EscreverDeNovo, MandarAAula, MudarOTexto, TirarAAula } from './dialogos-da-aula';
import { mudouNaAula } from './pecas';

// A GAVETA DE UMA AULA: o texto inteiro, a pergunta com a resposta certa, quem recebe e de onde saiu. A IA só propõe: a aula só vale depois de a
// pessoa ler e mandar. Quem errou não aparece: o servidor não guarda.

const CORPO = 'treinos-aula';
/** Enquanto alguém pede o texto noutro aparelho, a gaveta olha de novo. */
const ESCREVENDO_MS = 4_000;
type Aberto = 'texto' | 'mandar' | 'deNovo' | 'tirar' | null;

export function GavetaDaAula({ id, lojaId, nome, voltarPara, aoFechar, aoMudar, aoTirar }: { id: string; lojaId: string; nome: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void; aoTirar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiTreino.aula(id, lojaId), 'Não consegui abrir esta aula agora. Ela está guardada.');
  const [aberto, setAberto] = useState<Aberto>(null);
  const escrita = useEnvio();
  const aviso = useEnvio();
  const escrevendoFora = !!g?.escrevendo && !escrita.enviando;
  useEffect(() => {
    if (!escrevendoFora) return;
    const relogio = window.setInterval(carregar, ESCREVENDO_MS);
    return () => window.clearInterval(relogio);
  }, [escrevendoFora, carregar]);

  const fechar = () => setAberto(null);
  const reler = () => {
    carregar();
    aoMudar();
  };
  const mudou = (e: ApiError) => mudouNaAula(e, { aoFechar: fechar, reler });
  const gravou = (frase: string) => (nova: Aula) => {
    fechar();
    toast.success(frase);
    trocar(nova);
    aoMudar();
  };
  const escrever = () => {
    if (!g) return;
    fechar();
    const corpo = { lojaId, versao: g.versao };
    void escrita.mandar(corpo, () => apiTreino.escrever(id, corpo), gravou('Escrita. Leia antes de mandar.'), (e) => {
      if (mudou(e)) return true;
      // A IA fora do ar responde com o motivo: não é uma resposta perdida, e a pessoa pode escrever ela mesma.
      escrita.setErro(handleApiError(e, 'Não consegui escrever a aula agora. Escreva você mesmo, ou tente daqui a pouco.'));
      return true;
    });
  };
  const lembrar = () => void aviso.mandar({ id }, () => apiTreino.lembrar(id, { lojaId }), gravou('Certo. Ela é a primeira do próximo turno de quem falta.'), mudou);
  const escrevendo = !!g?.escrevendo || escrita.enviando;
  const mexe = !!g?.podeGravar && esperaVoce(g);
  const parado = escrevendo || aviso.enviando;

  return (
    <>
      <Gaveta
        titulo={g?.nome ?? nome}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g && mexe && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={parado} onClick={() => setAberto('texto')}>
                {g.texto ? 'Mudar o texto' : 'Escrever eu mesmo'}
              </Button>
            )}
            {g && mexe && !g.texto && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado || !g.deOndeSaiu} onClick={escrever}>
                {escrevendo ? 'Escrevendo…' : 'Escrever a aula'}
              </Button>
            )}
            {g && mexe && g.texto && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado || !g.deOndeSaiu} onClick={() => setAberto('mandar')}>
                {g.mandada ? 'Mandar de novo' : 'Mandar'}
              </Button>
            )}
            {g?.podeGravar && g.situacao === 'noar' && g.deOndeSaiu && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado} onClick={lembrar}>
                {aviso.enviando ? 'Um instante…' : 'Lembrar quem falta'}
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Abrindo a aula" tentar={carregar}>
          {(a) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none" data-aula>
              <p className="break-words text-sm">{a.loja}, 2 minutos</p>
              <AFaixa faixa={topoDaAula(a)} />
              {(escrita.erro || aviso.erro) && (
                <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
                  {escrita.erro || aviso.erro}
                </p>
              )}
              {escrevendo && (
                <p role="status" className="break-words rounded-md bg-secondary px-3 py-2 text-sm font-semibold">
                  Estou escrevendo a aula com o texto do procedimento. Leva até um minuto.
                </p>
              )}
              {a.texto ? (
                <OTexto texto={a.texto} sobrou={a.sobrou} porIa={a.escritaPor === 'ia'} />
              ) : (
                !escrevendo && (
                  <Secao titulo="A aula">
                    <p className="break-words text-sm">Ainda sem texto. Eu escrevo só com o que está no procedimento, e você lê antes de mandar.</p>
                  </Secao>
                )
              )}
              {mexe && a.texto && a.deOndeSaiu && (
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={parado} onClick={() => setAberto('deNovo')}>
                  Escrever de novo, com o procedimento de agora
                </Button>
              )}
              <QuemRecebe a={a} />
              <DeOndeSaiu a={a} />
              {a.podeGravar && (
                <Button type="button" size="sm" variant="outline" disabled={parado} onClick={() => setAberto('tirar')}>
                  Tirar a aula
                </Button>
              )}
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && aberto === 'texto' && <MudarOTexto a={g} voltarPara={CORPO} aoFechar={fechar} aoGravar={gravou('Guardado.')} aoErro={mudou} />}
      {g && aberto === 'mandar' && <MandarAAula a={g} voltarPara={CORPO} aoFechar={fechar} aoGravar={gravou('Mandada. Eu conto quem fez.')} aoErro={mudou} />}
      {aberto === 'deNovo' && <EscreverDeNovo voltarPara={CORPO} aoFechar={fechar} aoEscrever={escrever} />}
      {g && aberto === 'tirar' && (
        <TirarAAula
          a={g}
          voltarPara={CORPO}
          aoFechar={fechar}
          aoErro={mudou}
          aoGravar={() => {
            toast.success('A aula saiu da lista.');
            aoTirar();
          }}
        />
      )}
    </>
  );
}

function OTexto({ texto, sobrou, porIa }: { texto: TextoDaAula; sobrou: readonly string[]; porIa: boolean }) {
  return (
    <>
      <Secao titulo="A aula">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {texto.passos.map((p, i) => (
            <li key={i} className="break-words">
              {p}
            </li>
          ))}
        </ol>
        {sobrou.length > 0 && (
          <p className="break-words rounded-md bg-warn/15 px-3 py-2 text-sm">
            <b>Não achei no procedimento:</b> {sobrou.join('; ')}. Se é assim que a casa faz, mude também o procedimento.
          </p>
        )}
        {porIa && <Dica>Quem escreveu foi a IA, só com o procedimento da casa. Confira antes de mandar.</Dica>}
      </Secao>
      <Secao titulo="A pergunta">
        <p className="break-words text-sm font-semibold">{texto.pergunta}</p>
        <ul className={LINHAS}>
          <Linha titulo={texto.certa}>
            <Selo tom="ok">A certa</Selo>
          </Linha>
          {texto.erradas.map((e) => (
            <Linha key={e} titulo={e} />
          ))}
        </ul>
        <Dica>Quem erra vê a certa e tenta de novo. Você vê só quem fez, nunca quem errou.</Dica>
      </Secao>
    </>
  );
}

function QuemRecebe({ a }: { a: Aula }) {
  return (
    <Secao titulo="Quem recebe">
      {a.quem.length === 0 ? (
        <p className="text-sm">Ninguém escolhido ainda. Você escolhe ao mandar.</p>
      ) : (
        <ul className={LINHAS}>
          {a.quem.map((p) => (
            <Linha key={p.id} titulo={p.nome} detalhe={[p.funcao, a.mandada && p.quando, p.lembrada && 'Lembrada'].filter(Boolean).join('. ')}>
              {a.mandada && <Selo tom={DE_QUEM_RECEBE[p.situacao].tom}>{DE_QUEM_RECEBE[p.situacao].rotulo}</Selo>}
            </Linha>
          ))}
        </ul>
      )}
      <Dica>Só dentro do turno. Curso obrigatório fora dele pode virar hora extra.</Dica>
    </Secao>
  );
}

function DeOndeSaiu({ a }: { a: Aula }) {
  const onde = a.deOndeSaiu && ONDE_SE_ESCREVE[a.deOndeSaiu.origem];
  return (
    <Secao titulo="De onde saiu">
      <Pares>
        <Par rotulo="Procedimento">{a.procedimento}</Par>
        {a.deOndeSaiu && <Par rotulo="Versão de">{a.deOndeSaiu.versaoDe}</Par>}
        {a.mandada && <Par rotulo="Mandada em">{[a.mandada.em, a.mandada.por && `por ${a.mandada.por}`].filter(Boolean).join(', ')}</Par>}
      </Pares>
      {onde && (
        <p className="break-words text-sm">
          {onde.nome}, em{' '}
          <Link href={onde.endereco} className="font-semibold underline underline-offset-2">
            {onde.caminho}
          </Link>
        </p>
      )}
    </Secao>
  );
}

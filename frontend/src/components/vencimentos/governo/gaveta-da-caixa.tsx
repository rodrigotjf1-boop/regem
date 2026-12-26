'use client';

import { useState } from 'react';
import { apiGoverno, type Caixa, type CaixaAberta } from '@/lib/api-governo';
import { O_QUE_TINHA, SELO_DA_CAIXA, TOM_DA_CAIXA, comMaiuscula, diaBr, faltam, noMeio, quemE } from '@/lib/governo';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { JaLiORelatorio, JaOlhei } from './dialogos-da-caixa';
import { DeAntes } from './leitura';
import { JanelaDaMensagem, JanelaDoCaminho, JanelaSemAdvogado, JanelaSemContador, LinkDeFora, NA_GAVETA, OQueAconteceu, Passos, RecadoDoErro, useMensagem } from './pecas';
import { Tarefas } from './tarefas';

// A GAVETA DE UMA CAIXA (protótipo `mockups/regem-certidoes-e-caixas.html`): quem olha, a última olhada, o que a lei diz se ninguém abrir, o
// pior caso e o último dia seguro contados dela, por que o Regem não abre e como olhar. A do Banco Central é um relatório: no lugar do
// pior caso, a lista das contas e das dívidas que a pessoa anotou, sem os saldos.

type JanelaAberta = 'caminho' | 'olhei' | 'relatorio' | 'sem_contador' | 'sem_advogado';

const Nota = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

export function GavetaDaCaixa({ caixa, aoFechar, aoMudar, aoAjustar }: {
  caixa: Caixa;
  aoFechar: () => void;
  /** A lista lê de novo. */
  aoMudar: () => void;
  aoAjustar: () => void;
}) {
  const { l, carregar, trocar } = useLeitura(() => apiGoverno.caixa(caixa), 0, 'Não consegui abrir a caixa agora.');
  const [janela, setJanela] = useState<JanelaAberta | null>(null);
  const reler = () => {
    setJanela(null);
    carregar();
    aoMudar();
  };
  const pergunta = useMensagem(reler);
  const c = l.tipo === 'ok' ? l.v : null;
  const props = (aberta: CaixaAberta) => ({
    c: aberta,
    aoFechar: () => setJanela(null),
    aoMudar: (nova: CaixaAberta | null) => {
      if (!nova) return reler();
      trocar(nova);
      setJanela(null);
      aoMudar();
    },
  });
  const perguntar = (aberta: CaixaAberta) => {
    if (aberta.outroAbre?.quem === 'advogado') {
      if (!aberta.advogado) return setJanela('sem_advogado');
    } else if (!aberta.contador.nome) return setJanela('sem_contador');
    pergunta.pedir(() => apiGoverno.perguntarDaCaixa(aberta.caixa));
  };

  return (
    <>
      <Gaveta
        titulo={c?.nome ?? 'Caixa do governo'}
        aoFechar={aoFechar}
        voltarPara="caixas-titulo"
        rodape={
          c && (
            <>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setJanela('caminho')}>
                Ver o caminho
              </Button>
              {/* Quem abre é ele, ou há uma mensagem esperando por ele. */}
              {c.outroAbre && (c.situacao === 'chegou' || c.quem === c.outroAbre.quem) && (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={pergunta.enviando} onClick={() => perguntar(c)}>
                  {pergunta.enviando ? 'Um instante…' : `Perguntar ao ${c.outroAbre.quem === 'advogado' ? 'advogado' : 'contador'}`}
                </Button>
              )}
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setJanela(c.relatorio ? 'relatorio' : 'olhei')}>
                {c.relatorio ? 'Já li o relatório' : 'Já olhei'}
              </Button>
            </>
          )
        }
      >
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo a caixa…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {c && (
          <div id={NA_GAVETA} tabIndex={-1} className="space-y-4 outline-none">
            <p className={`text-sm ${texto2}`}>{c.sistema}</p>
            {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
            <RecadoDoErro erro={pergunta.erro} />
            <Faixa tom={TOM_DA_CAIXA[c.situacao]} titulo={c.faixa.titulo}>
              {c.faixa.texto}
            </Faixa>
            {c.tarefas.length > 0 && (
              <Secao titulo="Para fazer">
                <Tarefas itens={c.tarefas} hoje={c.hoje} aoMudar={reler} />
              </Secao>
            )}
            <Dados c={c} />
            {c.porQueNaoAbre && (
              <Secao titulo="Por que o Regem não abre">
                <p className="text-sm">{c.porQueNaoAbre}</p>
              </Secao>
            )}
            {c.bancoCentral && <DoBancoCentral bc={c.bancoCentral} aoAjustar={aoAjustar} />}
            {c.recesso && (
              <Secao titulo="O recesso">
                <p className="text-sm">{c.recesso}</p>
              </Secao>
            )}
            <Secao titulo={c.quem === 'contador' ? 'Como funciona' : 'Como olhar'}>
              <Passos passos={c.comoOlhar.passos} />
              <p className={`text-sm ${texto2}`}>{c.comoOlhar.aviso}</p>
            </Secao>
            <Secao titulo="O que aconteceu">
              <OQueAconteceu itens={c.historico} />
            </Secao>
          </div>
        )}
      </Gaveta>

      {c && janela === 'caminho' && <JanelaDoCaminho titulo={`Como olhar: ${noMeio(c.nome)}`} caminho={c.comoOlhar} doOutro={c.quem === 'contador'} aoFechar={() => setJanela(null)} />}
      {c && janela === 'olhei' && <JaOlhei {...props(c)} />}
      {c?.bancoCentral && janela === 'relatorio' && <JaLiORelatorio {...props(c)} antes={c.bancoCentral.itens} />}
      {c && janela === 'sem_contador' && <JanelaSemContador contador={c.contador} aoFechar={() => setJanela(null)} />}
      {janela === 'sem_advogado' && <JanelaSemAdvogado aoAjustar={aoAjustar} aoFechar={() => setJanela(null)} />}
      {pergunta.m && <JanelaDaMensagem titulo={`Perguntar ao ${pergunta.m.para.quem}`} m={pergunta.m} contador={c?.contador} aoFechar={pergunta.fechar} />}
    </>
  );
}

function Dados({ c }: { c: CaixaAberta }) {
  const lembrete = c.lembrete && (c.lembrete < c.hoje ? `passou ${faltam(c.lembrete, c.hoje)}` : faltam(c.lembrete, c.hoje));
  return (
    <Secao titulo={c.relatorio ? 'O relatório' : 'A caixa'}>
      <Pares>
        <Par rotulo="Situação">
          <Selo tom={SELO_DA_CAIXA[c.situacao].tom}>{SELO_DA_CAIXA[c.situacao].rotulo}</Selo>
        </Par>
        <Par rotulo="Quem olha">
          {comMaiuscula(quemE(c.quem, c.quemNome))}
          {!c.relatorio && <Nota>Muda nos ajustes.</Nota>}
        </Par>
        {c.caixa === 'receita' && (
          <Par rotulo="A procuração">
            Ainda não dada
            <Nota>A consulta oficial, que depende dela, ainda não está em uso no Regem.</Nota>
          </Par>
        )}
        <Par rotulo="Última olhada">
          {c.ultima ? (
            <>
              {diaBr(c.ultima.dia)}
              <Nota>
                {faltam(c.ultima.dia, c.hoje)}, por {c.ultima.nome ?? quemE(c.ultima.quem, null)}. {O_QUE_TINHA[c.ultima.resultado]}.
              </Nota>
            </>
          ) : (
            'Ninguém marcou ainda'
          )}
        </Par>
        <Par rotulo={c.relatorio ? 'O que ele mostra' : 'Se ninguém abrir'}>{c.regra}</Par>
        {c.piorCaso && (
          <Par rotulo="Pior caso">
            {diaBr(c.piorCaso)}
            <Nota>Uma mensagem que chegasse logo depois da última olhada em que não havia nada.</Nota>
          </Par>
        )}
        {c.diaSeguro && (
          <Par rotulo="Último dia seguro">
            {diaBr(c.diaSeguro)}
            <Nota>{comMaiuscula(faltam(c.diaSeguro, c.hoje))}. O dia útil antes do pior caso.</Nota>
          </Par>
        )}
        <Par rotulo="Próximo lembrete">
          {c.lembrete ? (
            <>
              {diaBr(c.lembrete)}
              <Nota>{lembrete}</Nota>
            </>
          ) : c.situacao === 'chegou' ? (
            'Quando a mensagem for aberta'
          ) : (
            'Depois da primeira olhada'
          )}
        </Par>
        <Par rotulo="O que o Regem sabe dela">{c.sabe}</Par>
      </Pares>
    </Secao>
  );
}

function DoBancoCentral({ bc, aoAjustar }: { bc: NonNullable<CaixaAberta['bancoCentral']>; aoAjustar: () => void }) {
  return (
    <>
      <Secao titulo="O que o Regem guarda">
        <p className="text-sm">{bc.guarda}</p>
        {bc.itens.length > 0 ? (
          <>
            <ul className="divide-y divide-border rounded-md border border-border text-sm" aria-label="Contas e dívidas anotadas">
              {bc.itens.map((i, n) => (
                <li key={n} className="flex flex-wrap items-center gap-2 p-3">
                  <span className="min-w-0 flex-1 basis-44 break-words">
                    <b className="block">{i.banco}</b>
                    <Nota>{[i.especie === 'divida' ? 'Dívida' : 'Conta', i.tipo, i.desde && `desde ${diaBr(i.desde)}`].filter(Boolean).join(' · ')}</Nota>
                  </span>
                  {!i.conhecida && <Selo tom="aviso">Não conheço</Selo>}
                </li>
              ))}
            </ul>
            {bc.listaDe && <p className={`text-xs ${texto2}`}>A lista é de {diaBr(bc.listaDe)}.</p>}
          </>
        ) : (
          <p className={`text-sm ${texto2}`}>{bc.listaDe ? `Em ${diaBr(bc.listaDe)}, o relatório não tinha nenhuma.` : 'Nenhuma lista anotada ainda.'}</p>
        )}
      </Secao>
      {bc.passosDaDesconhecida.length > 0 && (
        <Secao titulo="Com a conta que você não conhece">
          <Passos passos={bc.passosDaDesconhecida} />
        </Secao>
      )}
      <Secao titulo="BC Protege+">
        <p className="text-sm">{bc.protege.ligadoEm ? `Você disse em ${diaBr(bc.protege.ligadoEm)} que está ligado.` : 'Ninguém anotou se está ligado. Com ele, o banco consulta antes de abrir conta no nome da empresa.'}</p>
        <span className="flex flex-wrap gap-2">
          <LinkDeFora endereco={bc.protege.endereco}>Abrir a página do BC Protege+</LinkDeFora>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoAjustar}>
            Anotar nos ajustes
          </Button>
        </span>
      </Secao>
    </>
  );
}

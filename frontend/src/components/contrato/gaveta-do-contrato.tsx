'use client';

import { useState } from 'react';
import type { EnvelopeDoContrato, GavetaDoContrato as Dados } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { AnexarPapel } from './anexar-papel';
import { CancelarEnvelope } from './cancelar-envelope';
import { EnvelopeNoPapel } from './envelope-no-papel';
import { EnvelopePelaInternet } from './envelope-pela-internet';
import { FaixaDoContrato } from './faixa-do-contrato';
import { NoEnvelope } from './no-envelope';
import { QuemAssina } from './quem-assina';
import { TermoAParte } from './termo-a-parte';
import { envelopeDaVez, PODE_CANCELAR, primeiroDe, seloDoEnvelope } from './textos-do-contrato';
import { useAcoesDoContrato } from './use-acoes-do-contrato';

// A GAVETA "CONTRATO E DOCUMENTOS" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Contrato e assinatura",
// linhas 2943–3110), aberta por cima da gaveta da admissão: o que vai no envelope, o termo à parte, quem assina e o jeito de
// assinar — no papel (imprimir, anexar a cópia) ou pela internet (o link pelo WhatsApp, o lembrete, o PDF assinado). Os
// estados de carregando e de erro com "Tentar de novo" vêm da leitura de quem abre (a parte em linha, que já leu).

export type ErroDaLeitura = { texto: string; aviso: boolean } | null;

export function GavetaDoContrato({
  admissaoId,
  dados,
  erro,
  aoTentarDeNovo,
  aoFechar,
  aoMudar,
  voltarPara,
}: {
  admissaoId: string;
  dados: Dados | null;
  erro: ErroDaLeitura;
  aoTentarDeNovo: () => void;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  if (!dados) {
    return (
      <Gaveta titulo="Contrato e documentos" aoFechar={aoFechar} voltarPara={voltarPara} media>
        {erro ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 basis-60">{erro.texto}</span>
            {!erro.aviso && (
              <Button type="button" variant="outline" size="sm" onClick={aoTentarDeNovo}>
                Tentar de novo
              </Button>
            )}
          </div>
        ) : (
          <p className={`text-sm ${texto2}`}>Carregando o envelope…</p>
        )}
      </Gaveta>
    );
  }
  return (
    <GavetaComOsDados admissaoId={admissaoId} dados={dados} erro={erro} aoTentarDeNovo={aoTentarDeNovo} aoFechar={aoFechar} aoMudar={aoMudar} voltarPara={voltarPara} />
  );
}

function GavetaComOsDados({
  admissaoId,
  dados,
  erro,
  aoTentarDeNovo,
  aoFechar,
  aoMudar,
  voltarPara,
}: {
  admissaoId: string;
  dados: Dados;
  erro: ErroDaLeitura;
  aoTentarDeNovo: () => void;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const acoes = useAcoesDoContrato(admissaoId, dados, aoMudar);
  const [anexando, setAnexando] = useState<EnvelopeDoContrato | null>(null);
  const [cancelando, setCancelando] = useState<EnvelopeDoContrato | null>(null);

  const quem = dados.pessoa.primeiroNome;
  const nome = dados.pessoa.nome ?? quem;
  const principal = envelopeDaVez(dados.envelopes, 'admissao');
  const termo = envelopeDaVez(dados.envelopes, 'termo_imagem');
  const encerrada = dados.situacaoDaAdmissao === 'encerrada';
  const quemLoja = primeiroDe(principal?.assinante?.nome ?? dados.assinante?.nome);
  const modo = principal?.modo ?? (dados.assinaturaEletronica ? 'eletronico' : 'papel');
  const selo = seloDoEnvelope(principal);
  const seloDoTermo = termo ? seloDoEnvelope(termo) : null;
  const podeCancelar = !!principal && !encerrada && PODE_CANCELAR.includes(principal.situacao);

  return (
    <Gaveta
      titulo={`Contrato e documentos · ${nome}`}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      media
      rodape={
        <>
          {podeCancelar && (
            <Button type="button" variant="ghost" className="mr-auto" disabled={acoes.ocupado} onClick={() => setCancelando(principal)}>
              Cancelar o envelope
            </Button>
          )}
          <Button type="button" variant="outline" className={podeCancelar ? '' : 'ml-auto'} onClick={aoFechar}>
            Voltar à admissão
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap gap-1.5">
          <Selo tom={selo.tom}>{selo.texto}</Selo>
          {seloDoTermo && (
            <Selo tom={seloDoTermo.tom} quebrar>
              Termo: {seloDoTermo.texto.toLowerCase()}
            </Selo>
          )}
        </div>

        {erro && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
            <span className="min-w-0 flex-1 basis-60">Não deu para ler o envelope de novo: o que aparece aqui pode estar velho.</span>
            {!erro.aviso && (
              <Button type="button" variant="outline" size="sm" onClick={aoTentarDeNovo}>
                Tentar de novo
              </Button>
            )}
          </div>
        )}

        {encerrada && (
          <FaixaDoContrato tom="aviso" titulo="A admissão foi encerrada">
            O envelope fica guardado como está; nada mais sai para assinar.
          </FaixaDoContrato>
        )}

        <section className="space-y-2" aria-labelledby="contrato-envelope-titulo">
          <h3 id="contrato-envelope-titulo" className="m-0 font-display text-base font-bold">
            No envelope (assina tudo de uma vez)
          </h3>
          <NoEnvelope dados={dados} env={principal} encerrada={encerrada} acoes={acoes} />
        </section>

        {(dados.termoPedido || termo) && (
          <section className="space-y-2" aria-labelledby="contrato-termo-titulo">
            <h3 id="contrato-termo-titulo" className="m-0 font-display text-base font-bold">
              À parte, opcional
            </h3>
            <TermoAParte
              dados={dados}
              termo={termo}
              encerrada={encerrada}
              internetVale={dados.assinaturaEletronica}
              acoes={acoes}
              aoAnexar={setAnexando}
              aoCancelar={setCancelando}
              aoVoltar={aoFechar}
            />
          </section>
        )}

        <section className="space-y-2" aria-labelledby="contrato-quem-titulo">
          <h3 id="contrato-quem-titulo" className="m-0 font-display text-base font-bold">
            Quem assina
          </h3>
          <QuemAssina dados={dados} env={principal} />
        </section>

        <section className="space-y-2" aria-labelledby="contrato-assinar-titulo">
          <h3 id="contrato-assinar-titulo" className="m-0 font-display text-base font-bold">
            {modo === 'papel' ? 'Assinar no papel' : 'Assinatura pela internet'}
          </h3>
          {modo === 'papel' && dados.menor18 && (
            <FaixaDoContrato tom="info" titulo="Menor de 18 anos: assina no papel">
              {quem} assina junto com o responsável legal, que escreve o nome e o CPF ao lado da assinatura. O envelope já sai com a linha dele.
            </FaixaDoContrato>
          )}
          {modo === 'papel' && !dados.assinaturaEletronica && !dados.menor18 && (
            <FaixaDoContrato
              tom="info"
              titulo={dados.ajusteLigado ? 'A assinatura pela internet está ligada, mas ainda não vale' : 'A assinatura pela internet está desligada'}
            >
              {dados.ajusteLigado
                ? 'A DMS ainda não ligou a conta da assinatura. Até lá, o envelope sai para imprimir.'
                : 'É o padrão. Ela se liga em Pessoas › Contratação › Ajustes.'}
              {!dados.ajusteLigado && <span className="mt-0.5 block font-semibold">R$ 69,90 por mês · 20 documentos se ligada</span>}
            </FaixaDoContrato>
          )}
          {modo === 'papel' && dados.assinaturaEletronica && principal && (
            <FaixaDoContrato tom="info" titulo="Este envelope saiu para o papel">
              A assinatura pela internet foi ligada depois que ele foi montado. Para mandar pela internet, cancele e monte de novo.
            </FaixaDoContrato>
          )}
          {!principal ? (
            modo === 'eletronico' ? (
              <p className="m-0">
                Montado o envelope, o Regem manda o link de assinatura pelo WhatsApp a {quem}; {quemLoja} assina pela loja por esta gaveta. Cada um assina com um código de
                uso único que chega no próprio WhatsApp. O prazo é de {dados.prazoDias} dias.
              </p>
            ) : (
              <p className={`m-0 ${texto2}`}>Montado o envelope, ele sai aqui para imprimir.</p>
            )
          ) : encerrada ? (
            principal.temArquivo && (
              <Button type="button" variant="outline" disabled={acoes.ocupado} onClick={() => void acoes.baixarCopia(principal)}>
                Baixar a cópia assinada
              </Button>
            )
          ) : principal.modo === 'papel' ? (
            <EnvelopeNoPapel env={principal} quem={quem} quemLoja={quemLoja} acoes={acoes} aoAnexar={() => setAnexando(principal)} aoVoltar={aoFechar} />
          ) : (
            <EnvelopePelaInternet
              env={principal}
              quem={quem}
              quemLoja={quemLoja}
              prazoDias={dados.prazoDias}
              internetVale={dados.assinaturaEletronica}
              acoes={acoes}
              aoVoltar={aoFechar}
            />
          )}
        </section>
      </div>

      {anexando && (
        <AnexarPapel
          tipo={anexando.tipo}
          quem={quem}
          quemLoja={primeiroDe(anexando.assinante?.nome ?? dados.assinante?.nome)}
          aoFechar={() => setAnexando(null)}
          aoAnexar={(arquivo) => acoes.anexar(anexando, arquivo)}
        />
      )}
      {cancelando && <CancelarEnvelope envelope={cancelando} quem={quem} aoFechar={() => setCancelando(null)} aoCancelar={() => acoes.cancelar(cancelando)} />}
    </Gaveta>
  );
}

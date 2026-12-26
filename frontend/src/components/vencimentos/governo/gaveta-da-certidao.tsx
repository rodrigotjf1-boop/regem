'use client';

import { useState } from 'react';
import { apiGoverno, type CertidaoAberta, type DocumentoDaCertidao } from '@/lib/api-governo';
import { SELO_DA_CERTIDAO, TOM_DA_CERTIDAO, deOnde, diaBr, faltam, nomeDoResultado, noMeio, plural, temResultado } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { abrirEmOutraAba } from '../pecas';
import { ApagarOArquivo, LiberarAoGerente, MarcarQuemDepende, MudarOModo, NaoSaiu, Tirando, type PropsDoDialogo } from './dialogos-da-certidao';
import { EnviarACertidao } from './enviar-certidao';
import { DeAntes } from './leitura';
import { JanelaDaMensagem, JanelaDoCaminho, JanelaSemContador, NA_GAVETA, OQueAconteceu, Passos, RecadoDoErro, useEnvio, useMensagem } from './pecas';

// A GAVETA DA CERTIDÃO (protótipo `mockups/regem-certidoes-e-caixas.html`): a validade e o último dia seguro com a conta deles, para quem
// ela vale, o modo, como tirar, o que fazer se não sair, a regra com a fonte e o que aconteceu. A situação e as frases vêm do servidor. O
// gerente abre só a que foi liberada para ele, e só lê.

type JanelaAberta = 'caminho' | 'enviar' | 'tirando' | 'modo' | 'liberar' | 'nao_saiu' | 'depende' | 'sem_contador' | { apagar: DocumentoDaCertidao };

const Nota = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

export function GavetaDaCertidao({
  id,
  noCaminho = false,
  presidente,
  lojas,
  aoFechar,
  aoMudar,
  aoAbrirOutra,
}: {
  id: string;
  /** "Como tirar a federal": a gaveta já abre com o caminho na frente. */
  noCaminho?: boolean;
  presidente: boolean;
  lojas: readonly { id: string; nome: string }[];
  aoFechar: () => void;
  /** A lista lê de novo. */
  aoMudar: () => void;
  aoAbrirOutra: (id: string) => void;
}) {
  const { l, carregar, trocar } = useLeitura(() => apiGoverno.certidao(id), 0, 'Não consegui abrir a certidão agora.');
  const [janela, setJanela] = useState<JanelaAberta | null>(noCaminho ? 'caminho' : null);
  const reler = () => {
    setJanela(null);
    carregar();
    aoMudar();
  };
  const envio = useEnvio(reler);
  const pergunta = useMensagem(reler);
  const c = l.tipo === 'ok' ? l.v : null;

  const props = (aberta: CertidaoAberta): PropsDoDialogo => ({
    c: aberta,
    aoFechar: () => setJanela(null),
    aoMudar: (nova) => {
      if (!nova) return reler();
      trocar(nova);
      setJanela(null);
      aoMudar();
    },
  });
  const perguntar = (aberta: CertidaoAberta) => {
    if (aberta.contador && !aberta.contador.nome) setJanela('sem_contador');
    else pergunta.pedir(() => apiGoverno.perguntarAoContador(aberta.id));
  };

  return (
    <>
      <Gaveta titulo={c?.nome ?? 'Certidão'} aoFechar={aoFechar} voltarPara="venc-titulo" rodape={c && <Pe c={c} presidente={presidente} esperando={pergunta.enviando} aoFechar={aoFechar} abrir={setJanela} perguntar={() => perguntar(c)} />}>
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo a certidão…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {c && (
          <div id={NA_GAVETA} tabIndex={-1} className="space-y-4 outline-none">
            <p className={`break-words text-sm ${texto2}`}>
              {c.orgao} · {deOnde(c)}
            </p>
            {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
            <RecadoDoErro erro={envio.erro || pergunta.erro} />
            <Faixa tom={TOM_DA_CERTIDAO[c.situacao]} titulo={c.faixa.titulo}>
              {c.faixa.texto}
            </Faixa>
            {!c.precisa && (
              <Faixa tom="neutro" titulo="Fora da lista">
                Você marcou que a empresa não precisa ter esta certidão. Ela volta em &quot;O que a empresa precisa ter&quot;.
              </Faixa>
            )}
            {c.dependencias.map((d) => (
              <Faixa key={d.id} tom="info" titulo="Alguém depende">
                {d.nome}: precisa dela valendo em {diaBr(d.ate)}. Ela fica sempre em dia até lá, e o aviso sai mais cedo.
              </Faixa>
            ))}
            <Dados c={c} presidente={presidente} abrir={setJanela} />
            {c.comoTirar && (
              <Secao titulo="Como tirar">
                <Passos passos={c.comoTirar.passos} />
                <p className={`text-sm ${texto2}`}>{c.comoTirar.aviso}</p>
              </Secao>
            )}
            {c.seNaoSair.length > 0 && (
              <Secao titulo="Se a certidão não sair">
                {c.seNaoSair.map((t) => (
                  <p key={t} className="text-sm">
                    {t}
                  </p>
                ))}
                {c.pendencias
                  .filter((p) => !p.resolvidaEm)
                  .map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm">
                      <span className="min-w-0 flex-1 basis-48 break-words">
                        <b className="block">Não saiu em {diaBr(p.dia)}</b>
                        {p.motivo}
                        <Nota>{[p.loja && `segurada pela ${p.loja}`, p.quem && `anotado por ${p.quem}`].filter(Boolean).join(' · ')}</Nota>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={envio.enviando}
                        aria-label={`Já se resolveu: a de ${diaBr(p.dia)}`}
                        onClick={() =>
                          void envio.mandar(
                            () => apiGoverno.resolvida(c.id, p.id),
                            (r) => {
                              toast.success('Anotado: já se resolveu.');
                              trocar(r.certidao);
                              aoMudar();
                              document.getElementById(NA_GAVETA)?.focus({ preventScroll: true });
                            },
                          )
                        }
                      >
                        Já se resolveu
                      </Button>
                    </div>
                  ))}
                <Button type="button" size="sm" variant="outline" onClick={() => setJanela('nao_saiu')}>
                  Anotar que não saiu
                </Button>
              </Secao>
            )}
            <Secao titulo="De onde vem a regra">
              <p className="break-words text-sm">{c.regra}</p>
            </Secao>
            {c.anteriores.length > 0 && (
              <Secao titulo="Os arquivos de antes">
                <ul className="divide-y divide-border rounded-md border border-border text-sm">
                  {c.anteriores.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2 p-3">
                      <span className="min-w-0 flex-1 basis-40">
                        Tirada em {diaBr(d.emitidaEm)}
                        <Nota>valeu até {diaBr(d.valeAte)}</Nota>
                      </span>
                      <Button type="button" size="sm" variant="outline" aria-label={`Abrir a tirada em ${diaBr(d.emitidaEm)}`} onClick={() => abrirODocumento(c.id, d)}>
                        Abrir
                      </Button>
                      <Button type="button" size="sm" variant="outline" aria-label={`Apagar a tirada em ${diaBr(d.emitidaEm)}`} onClick={() => setJanela({ apagar: d })}>
                        Apagar
                      </Button>
                    </li>
                  ))}
                </ul>
              </Secao>
            )}
            <Secao titulo="O que aconteceu">
              <OQueAconteceu itens={c.historico} />
            </Secao>
          </div>
        )}
      </Gaveta>

      {c && janela === 'caminho' && c.comoTirar && <JanelaDoCaminho titulo={`Como tirar a ${noMeio(c.nome)}`} caminho={c.comoTirar} aoFechar={() => setJanela(null)} />}
      {c && janela === 'enviar' && (
        <EnviarACertidao
          de={c}
          lojas={lojas}
          hoje={c.hoje}
          aoFechar={() => setJanela(null)}
          aoReler={reler}
          aoAbrir={aoAbrirOutra}
          aoGuardar={(nova) => {
            aoMudar();
            // O arquivo era de outra, e foi para o lugar certo: a gaveta passa a ser a dela.
            if (nova.id !== c.id) return aoAbrirOutra(nova.id);
            trocar(nova);
            setJanela(null);
          }}
        />
      )}
      {c && janela === 'tirando' && <Tirando {...props(c)} />}
      {c && janela === 'modo' && <MudarOModo {...props(c)} />}
      {c && janela === 'liberar' && <LiberarAoGerente {...props(c)} />}
      {c && janela === 'nao_saiu' && <NaoSaiu {...props(c)} lojas={lojas} />}
      {c && janela === 'depende' && <MarcarQuemDepende jaMarcada={c.id} aoFechar={() => setJanela(null)} aoMarcar={reler} aoReler={reler} />}
      {c && janela && typeof janela === 'object' && <ApagarOArquivo {...props(c)} documento={janela.apagar} />}
      {c?.contador && janela === 'sem_contador' && <JanelaSemContador contador={c.contador} aoFechar={() => setJanela(null)} />}
      {pergunta.m && <JanelaDaMensagem titulo="Perguntar ao contador" m={pergunta.m} contador={c?.contador} aoFechar={pergunta.fechar} />}
    </>
  );
}

const abrirODocumento = (certidaoId: string, d: DocumentoDaCertidao) => void abrirEmOutraAba(() => apiGoverno.arquivo(certidaoId, d.id), d.arquivo);

function Dados({ c, presidente, abrir }: { c: CertidaoAberta; presidente: boolean; abrir: (j: JanelaAberta) => void }) {
  const d = c.documento;
  const gerente = c.loja ? `o gerente da ${c.loja}` : 'os gerentes';
  // Na linha de baixo: ao lado de um texto curto ("Só você"), o botão ficava colado nele.
  const botao = (rotulo: string, j: JanelaAberta) => (
    <span className="mt-1 block">
      <Button type="button" size="sm" variant="outline" onClick={() => abrir(j)}>
        {rotulo}
      </Button>
    </span>
  );
  return (
    <Secao titulo="A certidão">
      <Pares>
        <Par rotulo="Situação">
          <span className="flex flex-wrap gap-1.5">
            <Selo tom={SELO_DA_CERTIDAO[c.situacao].tom}>{SELO_DA_CERTIDAO[c.situacao].rotulo}</Selo>
            {c.alguemDepende && <Selo tom="info">Alguém depende</Selo>}
          </span>
        </Par>
        {d && (
          <>
            <Par rotulo="Tirada em">{diaBr(d.emitidaEm)}</Par>
            <Par rotulo="Vale até">
              {diaBr(d.valeAte)}
              <Nota>
                {d.valeAte < c.hoje ? 'venceu' : 'vence'} {faltam(d.valeAte, c.hoje)}
              </Nota>
            </Par>
            {c.diaSeguro && c.situacao !== 'pedir' && (
              <Par rotulo="Último dia seguro">
                {diaBr(c.diaSeguro)}
                <Nota>
                  O vencimento menos a folga de {plural(c.folgaDias ?? 0, 'dia', 'dias')}, nos ajustes{c.recuou ? '; caiu em dia sem expediente e passou para o dia útil antes' : ''}.
                </Nota>
              </Par>
            )}
            {temResultado(c.tipo) && (
              <Par rotulo="O que ela diz">
                {nomeDoResultado(d.resultado) ?? 'Não foi anotado'}
                {d.resultado === 'efeito_negativa' && <Nota>Há dívida parcelada ou suspensa, e ela vale como a negativa.</Nota>}
              </Par>
            )}
            {d.numero && <Par rotulo="Número">{d.numero}</Par>}
          </>
        )}
        <Par rotulo="Vale para">{c.valePara}</Par>
        {presidente && <Par rotulo="CNPJ">{c.cnpj ?? 'Falta no cadastro fiscal, em Financeiro › Configuração.'}</Par>}
        {presidente && (
          <Par rotulo="O modo">
            {c.modo === 'sempre' ? 'Sempre em dia' : 'Só quando pedirem'}
            <Nota>
              {c.alguemDepende ? 'Enquanto alguém depende dela, fica sempre em dia.' : c.modoTravado ? 'Vale 180 dias: um aviso por semestre.' : 'Muda aqui ou nos ajustes.'}
            </Nota>
            {!c.alguemDepende && !c.modoTravado && botao('Mudar o modo', 'modo')}
          </Par>
        )}
        <Par rotulo="Quem tira">{c.quemTira}</Par>
        {c.andamentoAte && (
          <Par rotulo="Você tira até">
            {diaBr(c.andamentoAte)}
            <Nota>{faltam(c.andamentoAte, c.hoje)}</Nota>
            {botao('Mudar a data', 'tirando')}
          </Par>
        )}
        <Par rotulo="O arquivo">
          {d ? (
            <>
              {d.cnpjConferido ? 'O CNPJ confere com o cadastro.' : 'O CNPJ não foi conferido com o cadastro.'}
              <Nota>
                Quem abre: o presidente{c.liberadaEm ? ` e ${gerente}` : ''}. Cada abertura fica anotada.
              </Nota>
              <span className="mt-1 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => abrirODocumento(c.id, d)}>
                  Abrir o PDF
                </Button>
                {presidente && (
                  <Button type="button" size="sm" variant="outline" onClick={() => abrir({ apagar: d })}>
                    Apagar o arquivo
                  </Button>
                )}
              </span>
            </>
          ) : (
            'Nenhum ainda'
          )}
        </Par>
        {presidente && c.situacao !== 'em_dia' && (
          <Par rotulo="Quem vê">
            {c.liberadaEm ? `Você e ${gerente}` : 'Só você'}
            {botao(c.liberadaEm ? 'Tirar do gerente' : 'Liberar ao gerente', 'liberar')}
          </Par>
        )}
        {presidente && (
          <Par rotulo="Quem depende">
            {c.dependencias.length ? c.dependencias.map((x) => `${x.nome}, até ${diaBr(x.ate)}`).join('; ') : 'Ninguém marcado'}
            {botao('Marcar quem depende', 'depende')}
          </Par>
        )}
      </Pares>
    </Secao>
  );
}

/** Os botões do pé mudam com a situação; o principal é o que resolve. */
function Pe({ c, presidente, esperando, aoFechar, abrir, perguntar }: { c: CertidaoAberta; presidente: boolean; esperando: boolean; aoFechar: () => void; abrir: (j: JanelaAberta) => void; perguntar: () => void }) {
  if (!presidente)
    return (
      <Button type="button" variant="outline" onClick={aoFechar}>
        Fechar
      </Button>
    );
  const botao = (rotulo: string, j: JanelaAberta, principal = false) => (
    <Button type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => abrir(j)}>
      {rotulo}
    </Button>
  );
  switch (c.situacao) {
    case 'pendencia':
      return (
        <>
          {botao('Ver o caminho', 'caminho')}
          {botao('Enviar a certidão', 'enviar')}
          <Button type="button" className={BOTAO_DO_PE} disabled={esperando} onClick={perguntar}>
            {esperando ? 'Um instante…' : 'Perguntar ao contador'}
          </Button>
        </>
      );
    case 'andamento':
    case 'pedir':
      return (
        <>
          {botao('Ver o caminho', 'caminho')}
          {botao('Enviar a certidão', 'enviar', true)}
        </>
      );
    case 'em_dia':
      return (
        <>
          {botao(c.liberadaEm ? 'Tirar do gerente' : 'Liberar ao gerente', 'liberar')}
          {botao('Enviar a nova', 'enviar', true)}
        </>
      );
    default:
      return (
        <>
          {botao('Estou tirando', 'tirando')}
          {botao('Ver o caminho', 'caminho')}
          {botao('Enviar a certidão', 'enviar', true)}
        </>
      );
  }
}

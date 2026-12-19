'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Chave } from '@/components/ui/chave';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { Sigla } from './sigla';
import {
  ORIGEM_DO_CNPJ,
  ROTULO_DO_RELOGIO,
  TIPOS_DE_RELOGIO,
  cnpjComPontos,
  contagemDoBanco,
  lojaPodeUsar,
  type BancoDaSecullum,
  type LojaDaLigacao,
  type PassoDaLigacao,
  type TipoDoRelogio,
} from '@/lib/ponto-oficial';

// "LIGAR A SECULLUM" e "RELIGAR" em gaveta (PS-1 e PS-2; protótipo `mockups/regem-ponto-secullum.html`, aba "Ligar a
// Secullum"): 1) o usuário da Secullum criado só para o Regem; 2) o banco, quando o usuário vê mais de um; 3) as lojas, cada
// uma com a empresa da Secullum de mesmo CNPJ (o servidor confere) e o tipo do relógio, e o "Entendi" de que o terminal do
// Regem para de marcar nelas (PS-4). A senha vai uma vez, cifrada pela DMS, e nunca volta à tela (V54: campo sem
// preenchimento do navegador; ela some do estado assim que o servidor responde). Toda recusa do servidor termina em "Nada foi
// gravado." e aparece aqui como ele escreveu.

type Modo = 'ligar' | 'religar' | 'continuar';
type LojaNaTela = LojaDaLigacao & { usar: boolean; tipo: TipoDoRelogio | '' };

// Toda loja que casa pelo CNPJ nasce marcada (como no protótipo); a que não casa não pode ser marcada.
const paraTela = (lojas: LojaDaLigacao[]): LojaNaTela[] => lojas.map((l) => ({ ...l, usar: lojaPodeUsar(l).pode, tipo: l.tipoRelogio ?? '' }));

function Erro({ texto }: { texto: string }) {
  return (
    <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2.5 text-sm text-foreground">
      {texto}
    </div>
  );
}

export function LigarSecullum({
  modo,
  usuarioAtual,
  bancoJaEscolhido,
  aoFechar,
  aoConcluir,
}: {
  modo: Modo;
  /** O e-mail do usuário de agora (só no "Religar", só o presidente recebe). */
  usuarioAtual?: string | null;
  /** "Continuar a ligação" com o banco já escolhido: abre nas lojas. */
  bancoJaEscolhido?: boolean;
  aoFechar: () => void;
  aoConcluir: (mensagem: string) => void;
}) {
  const [passo, setPasso] = useState<1 | 2 | 3>(modo === 'continuar' && bancoJaEscolhido ? 3 : 1);
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const [bancos, setBancos] = useState<BancoDaSecullum[]>([]);
  const [bancoId, setBancoId] = useState<number | null>(null);
  const [lojas, setLojas] = useState<LojaNaTela[] | null>(null);
  const [lendoLojas, setLendoLojas] = useState(modo === 'continuar' && !!bancoJaEscolhido);
  const [ciente, setCiente] = useState(false);
  const religar = modo === 'religar';

  // "Continuar a ligação": as lojas que o servidor guardou (o banco já foi escolhido).
  useEffect(() => {
    if (!(modo === 'continuar' && bancoJaEscolhido)) return;
    let vivo = true;
    apiPontoOficial
      .lojasDaLigacao()
      .then((r) => vivo && setLojas(paraTela(r.lojas)))
      .catch((e) => vivo && setErro(e instanceof Error ? e.message : 'Não consegui abrir as lojas agora.'))
      .finally(() => vivo && setLendoLojas(false));
    return () => {
      vivo = false;
    };
  }, [modo, bancoJaEscolhido]);

  function aplicarPasso(r: PassoDaLigacao) {
    if (r.passo === 'banco') {
      setBancos(r.bancos);
      setBancoId(r.bancos[0]?.id ?? null);
      setPasso(2);
    } else {
      setLojas(paraTela(r.lojas));
      setPasso(3);
    }
  }

  async function conferirUsuario() {
    if (indo || !email.trim() || !senha) return;
    setErro('');
    setIndo(true);
    try {
      if (religar) {
        await apiPontoOficial.religar(email, senha);
        setSenha('');
        aoConcluir('Religado. O ponto volta a chegar na próxima leitura.');
        return;
      }
      const r = await apiPontoOficial.ligar(email, senha);
      setSenha('');
      aplicarPasso(r);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui conferir o usuário agora. Nada foi gravado.');
    } finally {
      setIndo(false);
    }
  }

  async function continuarComBanco() {
    if (indo || bancoId === null) return;
    setErro('');
    setIndo(true);
    try {
      aplicarPasso(await apiPontoOficial.escolherBanco(bancoId));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui ler as empresas deste banco agora. Nada foi gravado.');
    } finally {
      setIndo(false);
    }
  }

  const marcadas = (lojas ?? []).filter((l) => l.usar);
  const faltaTipo = marcadas.some((l) => !l.tipo);
  const podeLigar = marcadas.length > 0 && !faltaTipo && ciente && !indo;

  async function ligarLojas() {
    if (!lojas || !podeLigar) return;
    setErro('');
    setIndo(true);
    try {
      await apiPontoOficial.gravarLojas(
        lojas.map((l) => ({ unidadeId: l.unidadeId, usar: l.usar, tipoRelogio: l.usar ? (l.tipo as TipoDoRelogio) : null })),
        ciente,
      );
      aoConcluir('Ponto oficial ligado. A primeira leitura leva alguns minutos.');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui ligar agora. Nada foi gravado.');
    } finally {
      setIndo(false);
    }
  }

  const mudarLoja = (id: string, mudanca: Partial<LojaNaTela>) => setLojas((ls) => (ls ?? []).map((l) => (l.unidadeId === id ? { ...l, ...mudanca } : l)));
  const titulo = religar ? 'Religar a Secullum' : 'Ligar a Secullum';

  const rodape =
    passo === 1 ? (
      <>
        <span className={`mr-auto self-center text-sm ${texto2}`}>Você informa uma vez. Depois, o Regem lê sozinho.</span>
        <Button type="button" variant="outline" onClick={aoFechar}>
          Cancelar
        </Button>
        <Button type="button" disabled={indo || !email.trim() || !senha} onClick={conferirUsuario}>
          {indo ? 'Conferindo…' : religar ? 'Conferir e religar' : 'Conferir e continuar'}
        </Button>
      </>
    ) : passo === 2 ? (
      <>
        <Button type="button" variant="outline" onClick={() => { setErro(''); setPasso(1); }}>
          Voltar
        </Button>
        <Button type="button" disabled={indo || bancoId === null} onClick={continuarComBanco}>
          {indo ? 'Lendo as empresas…' : 'Continuar'}
        </Button>
      </>
    ) : (
      <>
        <span className={`mr-auto self-center text-sm ${texto2}`}>Depois de ligar, a primeira leitura leva alguns minutos.</span>
        <Button type="button" variant="outline" onClick={() => { setErro(''); setPasso(bancos.length > 1 ? 2 : 1); }}>
          Voltar
        </Button>
        <Button type="button" disabled={!podeLigar} onClick={ligarLojas}>
          {indo ? 'Ligando…' : 'Ligar o ponto oficial'}
        </Button>
      </>
    );

  return (
    <Gaveta titulo={titulo} aoFechar={aoFechar} rodape={rodape} media>
      <div className="space-y-5">
        {!religar && (
          <p>
            <Selo>Passo {passo} de 3</Selo>
          </p>
        )}

        {passo === 1 && (
          <>
            {!religar && (
              <section className="space-y-2" aria-labelledby="ligar-antes">
                <h3 id="ligar-antes" className="font-display text-base font-bold">
                  Antes, na Secullum
                </h3>
                <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                  <li>
                    Crie um usuário só para o Regem em Manutenções › Usuários › Cadastro, no botão “+” (Conta nova), com acesso às
                    empresas das suas lojas.
                  </li>
                  <li>
                    Ligue a integração em Manutenções › Integração com Sistemas: marque “Habilitar integração externa com sistemas” e
                    autorize só o usuário do Regem.
                  </li>
                  <li>Confira se o relógio da loja (ou o tablet) já manda as batidas à Secullum.</li>
                </ol>
              </section>
            )}
            <section className="space-y-3" aria-labelledby="ligar-usuario">
              <h3 id="ligar-usuario" className="font-display text-base font-bold">
                O usuário da Secullum
              </h3>
              {religar && (
                <p className="text-sm">
                  {usuarioAtual ? `O usuário de agora é ${usuarioAtual}. ` : ''}Informe o mesmo ou outro criado só para o Regem, com a senha
                  de agora.
                </p>
              )}
              <div className="space-y-1">
                <Label htmlFor="ligar-email">E-mail do usuário da Secullum</Label>
                <Input
                  id="ligar-email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  placeholder="nome@sualoja.com.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={indo}
                  data-foco-inicial
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ligar-senha">Senha do usuário da Secullum</Label>
                <Input
                  id="ligar-senha"
                  type="password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  disabled={indo}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') conferirUsuario();
                  }}
                />
              </div>
              {indo && (
                <p role="status" className="text-sm font-bold">
                  Conferindo o usuário na Secullum…
                </p>
              )}
              <p className={`text-sm ${texto2}`}>A senha vai cifrada para a DMS, que só a usa para ler o ponto. Ela nunca volta a esta tela.</p>
            </section>
            {!religar && (
              <section className="space-y-2" aria-labelledby="ligar-le">
                <h3 id="ligar-le" className="font-display text-base font-bold">
                  O que o Regem vai ler
                </h3>
                <ul className="list-disc space-y-0.5 pl-5 text-sm">
                  <li>As batidas de cada pessoa.</li>
                  <li>Os totais do mês que a Secullum calcula.</li>
                  <li>As empresas e as pessoas (o nome e o CPF), para casar com o Regem.</li>
                </ul>
                <p className={`text-sm ${texto2}`}>O Regem não grava, não ajusta e não apaga nada na Secullum.</p>
              </section>
            )}
          </>
        )}

        {passo === 2 && (
          <fieldset className="space-y-3">
            <legend className="font-display text-base font-bold">Qual banco de dados?</legend>
            <p className="text-sm">Este usuário enxerga mais de um banco de dados da Secullum. Escolha o das suas lojas.</p>
            <ul className="space-y-2">
              {bancos.map((b) => (
                <li key={b.id}>
                  <label
                    htmlFor={`ligar-banco-${b.id}`}
                    className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm ${bancoId === b.id ? 'border-foreground bg-secondary' : 'border-input'}`}
                  >
                    <input
                      id={`ligar-banco-${b.id}`}
                      type="radio"
                      name="ligar-banco"
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                      checked={bancoId === b.id}
                      onChange={() => setBancoId(b.id)}
                    />
                    <span className="min-w-0 break-words">
                      <span className="block font-bold">{b.nome}</span>
                      {contagemDoBanco(b) && <span className={`block text-xs ${texto2}`}>{contagemDoBanco(b)}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className={`text-sm ${texto2}`}>
              Este passo só aparece quando há mais de um banco. Uma rede com várias lojas costuma usar um banco só, com uma empresa por
              CNPJ.
            </p>
          </fieldset>
        )}

        {passo === 3 && (
          <>
            <section className="space-y-3" aria-labelledby="ligar-lojas">
              <h3 id="ligar-lojas" className="font-display text-base font-bold">
                Cada loja com a empresa da Secullum
              </h3>
              <p className="text-sm">O Regem casa cada loja com a empresa da Secullum pelo CNPJ. Marque as lojas que vão usar o ponto oficial.</p>
              {lendoLojas && (
                <p role="status" className={`text-sm ${texto2}`}>
                  Lendo as lojas…
                </p>
              )}
              {lojas && lojas.length === 0 && <p className="text-sm">Nenhuma loja nesta empresa.</p>}
              <ul className="space-y-3">
                {(lojas ?? []).map((l) => {
                  const { pode, motivo } = lojaPodeUsar(l);
                  const idTipo = `ligar-relogio-${l.unidadeId}`;
                  return (
                    <li key={l.unidadeId} className="space-y-2 rounded-md border border-input p-3">
                      {/* O nome, o CNPJ e os selos usam a largura toda; a chave vai na linha dela (no celular, ao lado do texto,
                          a chave espremia o CNPJ em 8 linhas — roteiro ponto-oficial, 320 px). */}
                      <div className="space-y-1">
                        <p className="break-words font-bold">{l.nome}</p>
                        {/* Sem CNPJ, o selo abaixo já diz o que fazer. */}
                        {l.cnpj && (
                          <p className={`break-words text-sm ${texto2}`}>
                            CNPJ {cnpjComPontos(l.cnpj)}
                            {l.cnpjOrigem ? `, ${ORIGEM_DO_CNPJ[l.cnpjOrigem]}` : ''}
                            {l.empresa ? ` · na Secullum: ${l.empresa.nome}` : ''}
                          </p>
                        )}
                        <p className="flex flex-wrap gap-1.5">
                          {pode ? <Selo tom="ok">Mesmo CNPJ</Selo> : <Selo tom="aviso" quebrar>{motivo}</Selo>}
                          {l.empresa?.desativada && <Selo tom="aviso">Desativada na Secullum</Selo>}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span className="text-sm font-semibold" aria-hidden="true">
                          Usar nesta loja
                        </span>
                        <Chave
                          ligada={l.usar}
                          ocupada={!pode || indo}
                          rotulo={`Usar o ponto oficial na loja ${l.nome}`}
                          aoMudar={(v) => mudarLoja(l.unidadeId, { usar: v })}
                        />
                      </div>
                      {l.usar && (
                        <div className="space-y-1">
                          <Label htmlFor={idTipo}>O relógio de ponto da loja {l.nome}</Label>
                          <Select id={idTipo} value={l.tipo} disabled={indo} onChange={(e) => mudarLoja(l.unidadeId, { tipo: e.target.value as TipoDoRelogio | '' })}>
                            <option value="">Escolha o tipo do relógio</option>
                            {TIPOS_DE_RELOGIO.map((t) => (
                              <option key={t} value={t}>
                                {ROTULO_DO_RELOGIO[t]}
                              </option>
                            ))}
                          </Select>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className={`text-sm ${texto2}`}>
                O CNPJ de cada loja vem do estabelecimento no eSocial, da configuração fiscal da loja ou do cadastro da empresa
                (Financeiro › Configuração).
              </p>
              <p className={`text-sm ${texto2}`}>
                O tipo do relógio decide o que a contratação pede de quem entra: com o <Sigla>REP-C</Sigla> da Portaria 1510, o PIS da
                pessoa. O Blue da RW Tech é <Sigla>REP-C</Sigla> da Portaria 1510, e o Blue 671, da 671; o tipo está na etiqueta e no
                atestado técnico do relógio.
              </p>
              {faltaTipo && (
                <p className="text-sm font-bold" role="status">
                  Escolha o relógio de cada loja marcada.
                </p>
              )}
            </section>
            <section className="space-y-3" aria-labelledby="ligar-terminal">
              <h3 id="ligar-terminal" className="font-display text-base font-bold">
                O terminal de ponto do Regem
              </h3>
              <div role="note" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm">
                <b className="block">Nas lojas marcadas, o terminal de ponto do Regem e o “Meu ponto” param de marcar</b>
                <span>
                  A partir de agora, a batida dessas lojas é só a da Secullum, para a loja não ter dois registros. O que o terminal já
                  marcou continua guardado.
                </span>
              </div>
              <label htmlFor="ligar-ciente" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
                <input
                  id="ligar-ciente"
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
                  checked={ciente}
                  disabled={indo}
                  onChange={(e) => setCiente(e.target.checked)}
                />
                <span>Entendi que o terminal do Regem para de marcar nestas lojas</span>
              </label>
            </section>
          </>
        )}

        {erro && <Erro texto={erro} />}
      </div>
    </Gaveta>
  );
}

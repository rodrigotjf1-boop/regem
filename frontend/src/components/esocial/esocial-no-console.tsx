'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  apiEsocialDist,
  type AdmissaoParaTesteDist,
  type EmpresaNoEsocialDist,
  type EnvioDoEsocial,
  type VisaoDoEsocialDist,
} from '@/lib/api-esocial';
import { cnpjComMascara } from '@/lib/br';
import { Confirmar } from '@/components/distribuicao/confirmar-no-console';

// CONSOLE DA DMS → aba "eSocial" (frente 2 da contratação, mig 585; só a DIRETORIA — o servidor recusa os outros perfis com
// 403). Três partes: (1) o e-CNPJ A1 da DMS, que assina os envios de todas as empresas — o `.pfx` e a senha vão ao servidor,
// que confere (CNPJ, validade, chave privada), guarda CIFRADOS e devolve só o público; a tela nunca guarda nem mostra a senha
// (o campo esvazia depois de cada tentativa); (2) as empresas que avisaram a procuração no e-CAC → "Conferi a procuração" e o
// teste na produção restrita (um S-2190 de verdade, `tpAmb=2`, de uma admissão da empresa; o resultado chega pela consulta);
// (3) as recusas que são do lado da DMS (o formato e a assinatura), sem dado da pessoa. Listas em cartões (sem rolagem lateral).

const BOTAO = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40';
const NEUTRO = `${BOTAO} border border-slate-600 text-slate-100 hover:bg-slate-800`;
const PRIMARIO = `${BOTAO} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const CAMPO = 'h-10 w-full max-w-sm rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 outline-none focus:border-amber-500';
/** O `.pfx` de um e-CNPJ A1 tem poucos KB; o servidor recusa acima de 64 KB em base64. */
const PFX_MAX_BYTES = 48 * 1024;

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const dia = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');

function Selo({ tom, children }: { tom: 'crit' | 'warn' | 'ok' | 'neu'; children: React.ReactNode }) {
  const cor =
    tom === 'crit'
      ? 'border-red-500/50 bg-red-500/10 text-red-200'
      : tom === 'warn'
        ? 'border-amber-500/50 bg-amber-500/10 text-amber-100'
        : tom === 'ok'
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
          : 'border-slate-600 bg-slate-800/60 text-slate-200';
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cor}`}>{children}</span>;
}

const SITUACAO_DO_TESTE: Record<string, [string, 'crit' | 'warn' | 'ok' | 'neu']> = {
  enviando: ['Enviando', 'neu'],
  a_confirmar: ['A confirmar', 'warn'],
  aceito: ['Aceito', 'ok'],
  recusado: ['Recusado', 'crit'],
};

/** O arquivo em base64 (sem o "data:…;base64,"). */
function emBase64(arquivo: File): Promise<string> {
  return new Promise((ok, falhou) => {
    const leitor = new FileReader();
    leitor.onerror = () => falhou(new Error('Não deu para ler o arquivo.'));
    leitor.onload = () => ok(String(leitor.result ?? '').replace(/^data:[^,]*,/, ''));
    leitor.readAsDataURL(arquivo);
  });
}

export function EsocialNoConsole() {
  const [visao, setVisao] = useState<VisaoDoEsocialDist | null>(null);
  const [erro, setErro] = useState('');
  const leitura = useRef(0);

  const carregar = useCallback(async () => {
    const vez = ++leitura.current;
    try {
      const v = await apiEsocialDist.visao();
      if (vez === leitura.current) {
        setVisao(v);
        setErro('');
      }
    } catch (e) {
      if (vez === leitura.current) setErro(e instanceof Error ? e.message : 'Não deu para ler o eSocial.');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  /** Uma resposta nova do servidor vence a leitura que ainda estiver no caminho. */
  const aplicar = (v: VisaoDoEsocialDist) => {
    leitura.current++;
    setVisao(v);
    setErro('');
  };

  return (
    <section className="space-y-4" aria-labelledby="esocial-console-titulo">
      <div>
        <h2 id="esocial-console-titulo" className="text-sm font-semibold text-slate-100">
          eSocial · o envio da admissão pela DMS
        </h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-300">
          A DMS assina o registro preliminar (S-2190) e a admissão (S-2200) das empresas que ligaram o envio, por procuração no e-CAC. Aqui: o certificado que assina, a
          conferência da procuração de cada empresa e o teste na produção restrita, que libera o envio.
        </p>
      </div>
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center gap-2 text-sm text-red-300`} role="alert">
          <span className="min-w-0 flex-1 basis-60">{erro}</span>
          <button type="button" className={NEUTRO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!visao && !erro && <p className="text-sm text-slate-400">Carregando…</p>}
      {visao && (
        <>
          <CertificadoDaDms visao={visao} aoMudar={() => void carregar()} />
          <EmpresasDoEsocial visao={visao} aoMudar={aplicar} />
          <RecusasDaDms visao={visao} />
        </>
      )}
    </section>
  );
}

function CertificadoDaDms({ visao, aoMudar }: { visao: VisaoDoEsocialDist; aoMudar: () => void }) {
  const idArquivo = useId();
  const idSenha = useId();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const campoArquivo = useRef<HTMLInputElement>(null);
  const c = visao.certificado;
  const diasParaVencer = c.validoAte ? Math.floor((new Date(c.validoAte).getTime() - Date.now()) / 86_400_000) : null;

  async function enviar() {
    if (!arquivo || !senha) return;
    if (arquivo.size > PFX_MAX_BYTES) {
      setMsg({ ok: false, texto: 'O arquivo passa de 48 KB: não parece o .pfx de um e-CNPJ A1.' });
      return;
    }
    setEnviando(true);
    setMsg(null);
    try {
      const b64 = await emBase64(arquivo);
      const r = await apiEsocialDist.enviarCertificado(b64, senha);
      setMsg({ ok: true, texto: `Certificado guardado: CNPJ ${cnpjComMascara(r.cnpj)}, válido até ${dia(r.validoAte)}.` });
      setArquivo(null);
      if (campoArquivo.current) campoArquivo.current.value = '';
      aoMudar();
    } catch (e) {
      setMsg({ ok: false, texto: e instanceof Error ? e.message : 'O servidor recusou o certificado.' });
    } finally {
      // A senha nunca fica na tela depois da tentativa.
      setSenha('');
      setEnviando(false);
    }
  }

  return (
    <div className={`${CARTAO} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-100">O certificado da DMS (e-CNPJ A1)</h3>
        {!c.enviado ? (
          <Selo tom="crit">Não enviado</Selo>
        ) : diasParaVencer !== null && diasParaVencer < 0 ? (
          <Selo tom="crit">Vencido</Selo>
        ) : diasParaVencer !== null && diasParaVencer <= 30 ? (
          <Selo tom="warn">Vence em {diasParaVencer} dias</Selo>
        ) : (
          <Selo tom="ok">Em dia</Selo>
        )}
      </div>
      {c.enviado ? (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-slate-400">CNPJ</dt>
          <dd className="m-0 font-mono text-slate-100">{cnpjComMascara(c.cnpj)}</dd>
          <dt className="text-slate-400">Titular</dt>
          <dd className="m-0 min-w-0 break-words text-slate-100">{c.titular ?? '—'}</dd>
          <dt className="text-slate-400">Validade</dt>
          <dd className="m-0 text-slate-100">
            de {dia(c.validoDe)} até {dia(c.validoAte)}
          </dd>
          <dt className="text-slate-400">Enviado</dt>
          <dd className="m-0 text-slate-100">
            {quando(c.enviadoEm)}
            {c.enviadoPor ? `, por ${c.enviadoPor}` : ''}
          </dd>
        </dl>
      ) : (
        <p className="m-0 text-sm text-slate-300">Sem o certificado, nenhum envio sai: nem o das lojas, nem o teste na produção restrita.</p>
      )}
      {!visao.chaveDeSegredos && (
        <p className="m-0 text-sm text-amber-200" role="status">
          A chave de segredos do servidor não está configurada: o certificado não pode ser guardado. Configure-a no serviço da API antes de enviar.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={idArquivo} className="block text-xs font-semibold text-slate-300">
            {c.enviado ? 'Trocar pelo novo .pfx' : 'O arquivo .pfx do e-CNPJ A1'}
          </label>
          <input
            ref={campoArquivo}
            id={idArquivo}
            type="file"
            accept=".pfx,.p12,application/x-pkcs12"
            className="block w-full max-w-sm text-sm text-slate-200 file:mr-3 file:rounded-lg file:border file:border-slate-600 file:bg-slate-800 file:px-3 file:py-2 file:text-slate-100"
            onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={idSenha} className="block text-xs font-semibold text-slate-300">
            A senha do certificado
          </label>
          <input id={idSenha} type="password" autoComplete="new-password" className={CAMPO} value={senha} maxLength={200} onChange={(e) => setSenha(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARIO} disabled={!arquivo || !senha || enviando || !visao.chaveDeSegredos} onClick={() => void enviar()}>
          {enviando ? 'Conferindo…' : c.enviado ? 'Trocar o certificado' : 'Enviar o certificado'}
        </button>
        <span className="text-xs text-slate-400">O servidor confere o CNPJ, a validade e a chave, guarda cifrado e nunca devolve o arquivo nem a senha.</span>
      </div>
      {msg && (
        <p className={`m-0 text-sm ${msg.ok ? 'text-emerald-200' : 'text-red-300'}`} role={msg.ok ? 'status' : 'alert'}>
          {msg.texto}
        </p>
      )}
    </div>
  );
}

function EmpresasDoEsocial({ visao, aoMudar }: { visao: VisaoDoEsocialDist; aoMudar: (v: VisaoDoEsocialDist) => void }) {
  const [confirmar, setConfirmar] = useState<EmpresaNoEsocialDist | null>(null);
  const [teste, setTeste] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const fecharConfirmar = useCallback(() => setConfirmar(null), []);

  async function conferir(e: EmpresaNoEsocialDist) {
    setOcupado(true);
    try {
      aoMudar(await apiEsocialDist.conferirProcuracao(e.tenantId));
      setMsg({ ok: true, texto: `Procuração de ${e.nome} conferida.` });
      setConfirmar(null);
    } catch (err) {
      setMsg({ ok: false, texto: err instanceof Error ? err.message : 'Não deu certo.' });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className={`${CARTAO} space-y-3`}>
      <div>
        <h3 className="text-sm font-semibold text-slate-100">As empresas que avisaram a procuração</h3>
        <p className="mt-1 text-xs text-slate-300">
          Confira no e-CAC, com o certificado da DMS, que a procuração da empresa está lá e cobre os perfis do envio. Depois, o teste na produção restrita libera o envio dela.
        </p>
      </div>
      {msg && (
        <p className={`m-0 text-sm ${msg.ok ? 'text-emerald-200' : 'text-red-300'}`} role={msg.ok ? 'status' : 'alert'}>
          {msg.texto}
        </p>
      )}
      {visao.empresas.length === 0 ? (
        <p className="m-0 text-sm text-slate-400">Nenhuma empresa avisou a procuração ainda.</p>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {visao.empresas.map((e) => {
            const sit = e.ultimoTeste ? SITUACAO_DO_TESTE[e.ultimoTeste] : null;
            return (
              <li key={e.tenantId} className="space-y-2 rounded-lg border border-slate-800 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="min-w-0 break-words text-slate-100">{e.nome}</b>
                  {e.envioLigado ? <Selo tom="ok">Envio ligado</Selo> : <Selo tom="neu">Envio desligado</Selo>}
                  {e.procuracaoConferidaEm ? <Selo tom="ok">Procuração conferida</Selo> : <Selo tom="warn">Procuração a conferir</Selo>}
                  {e.testeRestritaEm ? <Selo tom="ok">Teste feito</Selo> : sit ? <Selo tom={sit[1]}>Teste: {sit[0]}</Selo> : null}
                </div>
                <p className="m-0 text-xs text-slate-300">
                  Avisou em {quando(e.procuracaoInformadaEm)}
                  {e.procuracaoConferidaEm ? ` · conferida em ${quando(e.procuracaoConferidaEm)}${e.procuracaoConferidaPor ? `, por ${e.procuracaoConferidaPor}` : ''}` : ''}
                  {e.testeRestritaEm ? ` · teste aceito em ${quando(e.testeRestritaEm)}${e.testeRestritaPor ? `, por ${e.testeRestritaPor}` : ''}` : ''}
                  {e.testeRestritaRecibo ? ` · recibo ${e.testeRestritaRecibo}` : ''}
                </p>
                <div className="flex flex-wrap gap-2">
                  {!e.procuracaoConferidaEm && (
                    <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => setConfirmar(e)}>
                      Conferi a procuração
                    </button>
                  )}
                  {e.procuracaoConferidaEm && (
                    <button type="button" className={NEUTRO} aria-expanded={teste === e.tenantId} onClick={() => setTeste(teste === e.tenantId ? null : e.tenantId)}>
                      {teste === e.tenantId ? 'Fechar o teste' : e.testeRestritaEm ? 'Testar de novo na produção restrita' : 'Testar na produção restrita'}
                    </button>
                  )}
                </div>
                {teste === e.tenantId && <TesteNaRestrita empresa={e} aoMudar={aoMudar} />}
              </li>
            );
          })}
        </ul>
      )}
      {confirmar && (
        <Confirmar
          titulo={`Conferiu a procuração de ${confirmar.nome}?`}
          texto="Confirme só depois de ver no e-CAC que a empresa deu a procuração à DMS nos perfis do registro preliminar e da admissão. Fica no registro do console com o seu nome."
          acao="Conferi"
          ocupado={ocupado}
          onConfirmar={() => void conferir(confirmar)}
          onFechar={fecharConfirmar}
        />
      )}
    </div>
  );
}

function TesteNaRestrita({ empresa, aoMudar }: { empresa: EmpresaNoEsocialDist; aoMudar: (v: VisaoDoEsocialDist) => void }) {
  const nomeDoGrupo = useId();
  const [lista, setLista] = useState<AdmissaoParaTesteDist[] | null>(null);
  const [erro, setErro] = useState('');
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [envio, setEnvio] = useState<EnvioDoEsocial | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    let vale = true;
    apiEsocialDist
      .admissoesParaTeste(empresa.tenantId)
      .then((l) => vale && setLista(l))
      .catch((e) => vale && setErro(e instanceof Error ? e.message : 'Não deu para ler as admissões.'));
    return () => {
      vale = false;
    };
  }, [empresa.tenantId]);

  async function testar() {
    if (!escolhida) return;
    setOcupado(true);
    setErro('');
    try {
      const r = await apiEsocialDist.testeNaRestrita(empresa.tenantId, escolhida);
      setEnvio(r.envio);
      aoMudar(r.visao);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'O teste não saiu.');
    } finally {
      setOcupado(false);
    }
  }

  async function consultar() {
    setOcupado(true);
    setErro('');
    try {
      const r = await apiEsocialDist.consultarTeste(empresa.tenantId);
      setEnvio(r.envio);
      aoMudar(r.visao);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'A consulta não saiu.');
    } finally {
      setOcupado(false);
    }
  }

  const sit = envio ? SITUACAO_DO_TESTE[envio.situacao] : null;
  return (
    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/40 p-3 text-sm">
      <p className="m-0 text-xs text-slate-300">
        Vai um registro preliminar (S-2190) de verdade ao ambiente de teste do eSocial (produção restrita), com os dados da admissão escolhida. Não vale na produção e não aparece
        na gaveta da loja.
      </p>
      {erro && (
        <p className="m-0 text-red-300" role="alert">
          {erro}
        </p>
      )}
      {!lista && !erro && <p className="m-0 text-slate-400">Lendo as admissões…</p>}
      {lista && lista.length === 0 && <p className="m-0 text-slate-400">A empresa não tem admissão em andamento para o teste.</p>}
      {lista && lista.length > 0 && (
        <fieldset className="m-0 space-y-1 border-0 p-0">
          <legend className="text-xs font-semibold text-slate-300">A admissão do teste</legend>
          {lista.map((a) => (
            <label key={a.admissaoId} className="flex min-h-10 items-start gap-2">
              <input
                type="radio"
                name={nomeDoGrupo}
                value={a.admissaoId}
                checked={escolhida === a.admissaoId}
                disabled={a.faltasS2190.length > 0}
                onChange={() => setEscolhida(a.admissaoId)}
                className="mt-1 h-4 w-4 accent-amber-500"
              />
              <span className="min-w-0">
                <span className="text-slate-100">
                  {a.primeiroNome} · {a.funcaoNome}
                </span>
                {a.faltasS2190.length > 0 && <span className="block text-xs text-amber-200">Falta para o S-2190: {a.faltasS2190.join(', ')}.</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARIO} disabled={!escolhida || ocupado} onClick={() => void testar()}>
          {ocupado ? 'Enviando…' : 'Enviar o teste'}
        </button>
        <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => void consultar()}>
          Consultar o teste
        </button>
      </div>
      {envio && sit && (
        <div className="space-y-1" role="status">
          <p className="m-0 flex flex-wrap items-center gap-2">
            <Selo tom={sit[1]}>{sit[0]}</Selo>
            <span className="text-xs text-slate-300">{envio.situacao === 'a_confirmar' ? 'O eSocial ainda processa: consulte em alguns minutos.' : ''}</span>
            {envio.recibo && <span className="font-mono text-xs text-slate-200">recibo {envio.recibo}</span>}
          </p>
          {envio.situacao === 'recusado' && (envio.ocorrencias ?? []).length > 0 && (
            <ul className="m-0 list-none space-y-0.5 p-0 text-xs text-slate-300">
              {(envio.ocorrencias ?? []).map((o, i) => (
                <li key={`${o.codigo}-${i}`} className="break-words">
                  <span className="font-mono text-slate-100">{o.codigo}</span> {o.descricao}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function RecusasDaDms({ visao }: { visao: VisaoDoEsocialDist }) {
  return (
    <div className={`${CARTAO} space-y-2`}>
      <h3 className="text-sm font-semibold text-slate-100">As recusas do lado da DMS (últimos 30 dias)</h3>
      <p className="m-0 text-xs text-slate-300">O formato do registro e a assinatura: problemas do Regem ou do certificado, não dos dados da pessoa. Só a empresa, o registro e os códigos.</p>
      {visao.recusas.length === 0 ? (
        <p className="m-0 text-sm text-slate-400">Nenhuma recusa do lado da DMS nos últimos 30 dias.</p>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {visao.recusas.map((r) => (
            <li key={r.id} className="rounded-lg border border-slate-800 p-3 text-sm">
              <p className="m-0 flex flex-wrap items-center gap-2">
                <b className="min-w-0 break-words text-slate-100">{r.empresa}</b>
                <Selo tom="crit">{r.motivo}</Selo>
                <span className="text-xs text-slate-400">
                  {r.evento} · {r.ambiente === 'restrita' ? 'produção restrita' : 'produção'} · {quando(r.quando)}
                </span>
              </p>
              {r.codigos.length > 0 && <p className="m-0 mt-1 font-mono text-xs text-slate-300">{r.codigos.join(' · ')}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

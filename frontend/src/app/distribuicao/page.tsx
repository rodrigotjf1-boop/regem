'use client';

import { useCallback, useEffect, useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import { clearDistToken, distApi, getDistToken, setToken } from '@/lib/api';
import { cnpjComMascara, cnpjLimpo } from '@/lib/br';
import { TokensIntegracao } from '@/components/distribuicao/tokens-integracao';
import { SugestoesRecusadas } from '@/components/distribuicao/sugestoes-recusadas';
import { IfoodPeloOrzuni } from '@/components/distribuicao/ifood-pelo-orzuni';
import { PrecosNa99 } from '@/components/distribuicao/precos-na-99';
import { ConferirComOsApps } from '@/components/distribuicao/conferir-com-os-apps';
import { MisterNoConsole } from '@/components/distribuicao/mister-no-console';
import { AppDoMisterNoConsole } from '@/components/distribuicao/app-do-mister-no-console';
import { AvaliacaoDoAtendente } from '@/components/distribuicao/avaliacao-do-atendente';
import { UsoDoAtendente } from '@/components/distribuicao/uso-do-atendente';
import { UsoDaIaNoConsole } from '@/components/distribuicao/uso-da-ia-no-console';
import { AvisosNoConsole } from '@/components/distribuicao/avisos-no-console';
import { DependenciasNoConsole } from '@/components/distribuicao/dependencias-no-console';
import { VigiaCodigoNoConsole } from '@/components/distribuicao/vigia-codigo-no-console';
import { RegrasPorCidadeNoConsole } from '@/components/distribuicao/regras-por-cidade-no-console';
import { EsocialNoConsole } from '@/components/esocial/esocial-no-console';
import { LalamoveNoConsole } from '@/components/distribuicao/lalamove-no-console';
import { PontoOficialNoConsole } from '@/components/distribuicao/ponto-oficial-no-console';
import { discoMedido } from '@/lib/servidor-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

const PERFIL_LABEL: Record<string, string> = { diretoria: 'Diretoria', tecnico: 'Técnico', financeiro: 'Financeiro' };
const NIVEL_COR: Record<string, string> = { fatal: 'text-red-400', error: 'text-amber-400', warn: 'text-slate-400' };
const PLANOS = ['basico', 'balcao', 'completo'];

function online(ts?: string | null) { return ts ? Date.now() - new Date(ts).getTime() < 5 * 60 * 1000 : false; }
function quando(ts?: string | null) { return ts ? new Date(ts).toLocaleString('pt-BR') : '—'; }
// Data AAAA-MM-DD → DD/MM/AAAA sem passar por Date (que puxaria o fuso e podia voltar um dia).
function dataBr(d?: string | null) { return d ? d.split('-').reverse().join('/') : '—'; }

// Situação da tabela do IBPT de uma UF (Lei 12.741) — a mesma conta do verificador da API.
function seloIbpt(s: any) {
  const base = 'rounded px-1.5 py-0.5 text-[11px]';
  if (s.situacao === 'ok')
    return <span className={`${base} bg-emerald-500/15 text-emerald-400`}>em dia{s.diasParaVencer != null ? ` · vence em ${s.diasParaVencer} d` : ''}</span>;
  if (!s.lojas) return <span className={`${base} bg-slate-500/15 text-slate-400`}>{s.situacao === 'vence_logo' ? 'vence logo' : 'sem tabela vigente'} · nenhuma loja</span>;
  if (s.situacao === 'vence_logo')
    return <span className={`${base} bg-amber-500/15 text-amber-300`}>vence em {s.diasParaVencer} d — envie a próxima</span>;
  return <span className={`${base} bg-rose-500/15 text-rose-300`}>{s.situacao === 'vencida' ? 'vencida' : 'sem tabela'} — cupom sai sem os tributos</span>;
}
function ehTeste(l: any) { return !l.cnpj; } // sem CNPJ = tenant de teste/dev
// Busca pelo CNPJ sem a pontuação e sem caixa — o CNPJ com letras (alfanumérico) também; só com algum número na busca.
function cnpjNaBusca(cnpj: unknown, busca: string): boolean {
  const b = cnpjLimpo(busca);
  return !!b && /\d/.test(b) && cnpjLimpo(String(cnpj ?? '')).includes(b);
}

// Status de licença (espelha o licenca.service): valida | a_vencer | vencida.
function statusLic(l: any): { k: string; label: string; cor: string } {
  const assinante = ['active', 'trialing', 'past_due'].includes(l.assinaturaStatus ?? '');
  if (l.status === 'bloqueado') return { k: 'vencida', label: 'Bloqueada', cor: 'text-red-400' };
  if (!l.trialAte) return { k: 'valida', label: assinante ? 'Assinatura' : 'Ativa', cor: 'text-emerald-400' };
  const ate = new Date(l.trialAte).getTime(); const agora = Date.now();
  if (ate < agora) return { k: 'vencida', label: 'Vencida', cor: 'text-red-400' };
  const dias = Math.ceil((ate - agora) / 86400000);
  if (dias <= 7) return { k: 'a_vencer', label: `Vence em ${dias}d`, cor: 'text-amber-400' };
  return { k: 'valida', label: assinante ? 'Assinatura' : `Trial ${dias}d`, cor: 'text-emerald-400' };
}

// Saúde dos 5 serviços do edge (F1) — badge por serviço. Verde=Running, vermelho=parado/
// ausente. Antes o /frota mostrava só "online" pelo heartbeat: Pg/Impressão caídos =
// verde. Agora o suporte vê QUAL serviço caiu sem pedir Get-Service ao lojista.
const SERVS: [string, string][] = [['pg', 'PG'], ['api', 'API'], ['sync', 'Sync'], ['impressao', 'Impr'], ['web', 'Web']];
function saudeBadges(l: any) {
  const s = l?.saude?.servicos;
  if (!s) return <span className="text-xs text-slate-600">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {SERVS.map(([k, label]) => {
        const st = s[k];
        const ok = st === 'Running';
        return (
          <span key={k} title={`${label}: ${st ?? '?'}`}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'}`}>
            {label}
          </span>
        );
      })}
      {Math.abs(Number(l.saude?.relogioDesvioS ?? 0)) > 120 && (
        // Relógio do PC da loja fora de hora: a regra "a mais nova vence" do sync descarta edições.
        <span title={`relógio ${Number(l.saude.relogioDesvioS) > 0 ? 'adiantado' : 'atrasado'} ${Math.abs(Number(l.saude.relogioDesvioS))}s em relação à nuvem`}
          className="rounded bg-amber-500/15 text-amber-400 px-1.5 py-0.5 text-[10px]">relógio</span>
      )}
      {l.saude?.restaurando && <span title={`restaurando (${l.saude.restoreProgresso ?? 0} linhas)`} className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-400">restore</span>}
    </div>
  );
}

// Infra da loja (disco, banco e backup) — vem no heartbeat: `discoLivreMb` na raiz e
// `saude.{bancoMb,bancoFalhasChecksum,bancoPctTransacoes,backup}`. Nada disso era
// exibido: o suporte só descobria disco cheio ou backup parado quando a loja quebrava.
function mb(v: any) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} GB` : `${Math.round(n)} MB`;
}
// "há 3 h" / "há 2 d" a partir das horas do último backup.
function idadeBackup(horas: any) {
  const h = Number(horas);
  if (!Number.isFinite(h)) return null;
  if (h < 1) return 'agora';
  return h < 48 ? `${Math.round(h)} h` : `${Math.floor(h / 24)} d`;
}
function selo(cor: 'ok' | 'alerta' | 'ruim' | 'neutro', texto: string, titulo: string, key: string) {
  const cls = {
    ok: 'bg-emerald-500/15 text-emerald-400',
    alerta: 'bg-amber-500/15 text-amber-400',
    ruim: 'bg-red-500/15 text-red-400',
    neutro: 'bg-slate-800 text-slate-400',
  }[cor];
  return <span key={key} title={titulo} className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${cls}`}>{texto}</span>;
}
function infraBadges(l: any) {
  const s = l?.saude ?? {};
  const itens: JSX.Element[] = [];

  // Disco livre — abaixo de 2 GB o Postgres e o backup começam a falhar.
  // Sem medição (null) não é "disco 0 MB" em vermelho: `Number(null)` é 0 (EDGE-R2-14).
  const disco = discoMedido(l?.discoLivreMb);
  if (disco !== null) {
    itens.push(selo(disco < 2048 ? 'ruim' : 'neutro', `disco ${mb(disco)}`, `espaço livre em disco: ${mb(disco)}${disco < 2048 ? ' — abaixo de 2 GB' : ''}`, 'disco'));
  }

  // Tamanho do banco local (informativo).
  const banco = Number(s.bancoMb);
  if (Number.isFinite(banco)) itens.push(selo('neutro', `bd ${mb(banco)}`, `tamanho do banco local: ${mb(banco)}`, 'bd'));

  // Último backup diário: falha ou mais de 48 h sem backup = vermelho.
  const b = s.backup;
  if (b) {
    const falhou = b.ok === false || !!b.erro;
    const h = Number(b.horas);
    const velho = Number.isFinite(h) && h > 48;
    itens.push(selo(falhou || velho ? 'ruim' : 'ok',
      `bkp ${falhou ? 'falhou' : (idadeBackup(b.horas) ?? '?')}`,
      falhou ? `último backup falhou: ${b.erro ?? 'erro não informado'}` : `último backup ${b.em ? quando(b.em) : '—'}${b.mb ? ` · ${mb(b.mb)}` : ''}${velho ? ' — mais de 48 h' : ''}`,
      'bkp'));
  } else {
    itens.push(selo('ruim', 'bkp —', 'a loja nunca reportou backup', 'bkp'));
  }

  // Falha de checksum de página = corrupção de disco. Qualquer valor > 0 é grave.
  const chk = Number(s.bancoFalhasChecksum);
  if (Number.isFinite(chk) && chk > 0) {
    itens.push(selo('ruim', `checksum ${chk}`, `${chk} falha(s) de checksum de página — suspeita de corrupção de disco, agir agora`, 'chk'));
  }

  // Quão perto o Postgres está de parar de aceitar escrita (wraparound).
  const pct = Number(s.bancoPctTransacoes);
  if (Number.isFinite(pct) && pct > 50) {
    itens.push(selo(pct > 80 ? 'ruim' : 'alerta', `tx ${Math.round(pct)}%`,
      `${Math.round(pct)}% do limite de transações do Postgres${pct > 80 ? ' — crítico, o banco pode parar de aceitar escrita' : ' — acompanhar'}`, 'tx'));
  }

  // A internet da loja (1.30.16): as conexões que o próprio sync abriu para a nuvem nos últimos 30 min — os MESMOS limites
  // da regra rede_instavel do vigia (`vigia.regras.ts`). Só com movimento que dê conta (20 aberturas ou mais).
  const rede = s.conexoesNuvem;
  const aberturas = Number(rede?.aberturas);
  const falhasPct = Number(rede?.falhasPct);
  if (Number.isFinite(aberturas) && aberturas >= 20 && falhasPct > 5) {
    itens.push(selo('alerta', `rede ${Math.round(falhasPct)}%`,
      `internet da loja perdendo conexões: ${falhasPct}% das ${aberturas} conexões com a nuvem não abriram nos últimos ${rede.janelaMin ?? 30} min — o roteador ou o modem podem precisar de reinício`, 'rede'));
  }

  if (!itens.length) return <span className="text-xs text-slate-600">—</span>;
  return <div className="flex flex-wrap gap-1">{itens}</div>;
}

export default function DistHome() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [aba, setAba] = useState<'frota' | 'telemetria' | 'licencas' | 'atualizacoes' | 'integracoes' | 'dependencias' | 'mister' | 'appmister' | 'atendente' | 'vigia' | 'regras' | 'avisos' | 'esocial' | 'ponto' | 'defora' | 'auditoria' | 'usuarios'>('frota');
  const [pedidosInteg, setPedidosInteg] = useState<any[] | null>(null);
  // Os achados do vigia de código que pedem atenção (o número ao lado da aba; a aba atualiza ao decidir).
  const [vigiaAtencao, setVigiaAtencao] = useState(0);
  // As regras por cidade que passaram de 180 dias sem conferência (o número ao lado da aba).
  const [regrasAConferir, setRegrasAConferir] = useState(0);
  // Filtros da aba Integrações (escala: muitos clientes) — por loja/CNPJ, canal e status.
  const [buscaInteg, setBuscaInteg] = useState('');
  const [fCanal, setFCanal] = useState('todos');
  const [fStatusInteg, setFStatusInteg] = useState('todos');
  // Modal p/ finalizar a integração do iFood: a distribuição cola o Merchant ID
  // (obtido no Portal do Desenvolvedor após o cliente autorizar) e ativa.
  const [modalIfood, setModalIfood] = useState<{ id: string; loja: string; merchant: string } | null>(null);
  const [frota, setFrota] = useState<any[] | null>(null);
  const [telemetria, setTelemetria] = useState<any[] | null>(null);
  const [detErro, setDetErro] = useState<any>(null); // erro selecionado (modal de detalhe)
  const [logCopiado, setLogCopiado] = useState(false); // feedback do botão "Copiar log"
  const [licencas, setLicencas] = useState<any[] | null>(null);
  const [usuarios, setUsuarios] = useState<any[] | null>(null);
  const [busca, setBusca] = useState('');
  const [fStatus, setFStatus] = useState('todas');
  const [ocultarTestes, setOcultarTestes] = useState(true);
  const [releases, setReleases] = useState<any[] | null>(null);
  // Tabela do IBPT (Lei 12.741) — situação por UF e o envio mensal do arquivo.
  const [ibpt, setIbpt] = useState<any[] | null>(null);
  const [enviandoIbpt, setEnviandoIbpt] = useState(false);
  const [msgIbpt, setMsgIbpt] = useState<{ ok: boolean; texto: string } | null>(null);
  const [auditoria, setAuditoria] = useState<any[] | null>(null);
  const [erro, setErro] = useState('');
  const [novo, setNovo] = useState({ nome: '', email: '', senha: '', perfil: 'tecnico' });
  const [rel, setRel] = useState({ versao: '', url: '', sha256: '', assinatura: '', assinaturaV2: '', expiraEm: '', notas: '', percentual: '10', lojasPiloto: [] as string[] });
  const [pctEdit, setPctEdit] = useState<Record<string, string>>({});

  const sair = useCallback(() => { clearDistToken(); router.replace('/distribuicao/login'); }, [router]);

  // F9.5 — ativar o 2º fator (TOTP) na conta da distribuição.
  async function ativarMfa() {
    try {
      const r: any = await distApi.mfaIniciar();
      if (r.ja) { alert('O 2FA já está ativo nesta conta.'); return; }
      const code = window.prompt(
        `Configure o 2FA no seu app autenticador (Google Authenticator / Authy).\n\n` +
        `Chave (digite manualmente): ${r.secret}\n\n` +
        `Depois informe o código de 6 dígitos gerado pelo app:`,
      );
      if (!code) return;
      await distApi.mfaConfirmar(code.trim());
      alert('2FA ativado! Nos próximos logins será pedido o código do app.');
    } catch (e) { alert(e instanceof Error ? e.message : 'Erro ao ativar 2FA'); }
  }

  const carregar = useCallback((perfil: string) => {
    distApi.frota().then(setFrota).catch(() => {});
    distApi.licencas().then(setLicencas).catch(() => {});
    if (perfil === 'diretoria' || perfil === 'tecnico') distApi.telemetria().then(setTelemetria).catch(() => {});
    if (perfil === 'diretoria' || perfil === 'tecnico') distApi.releases().then(setReleases).catch(() => {});
    if (perfil === 'diretoria' || perfil === 'tecnico') distApi.ibpt().then(setIbpt).catch(() => {});
    if (perfil === 'diretoria' || perfil === 'tecnico') distApi.pedidosIntegracao().then(setPedidosInteg).catch(() => {});
    if (perfil === 'diretoria' || perfil === 'tecnico') {
      distApi
        .vigiaCodigo()
        .then((r: any) => setVigiaAtencao(r && !r.semMigration ? Number(r.contagens?.atencao ?? 0) : 0))
        .catch(() => {});
      distApi
        .regrasPorCidade({ situacao: 'conferir_de_novo', busca: '' })
        .then((r: any) => setRegrasAConferir(r && !r.semMigration ? Number(r.contagens?.conferir_de_novo ?? 0) : 0))
        .catch(() => {});
    }
    if (perfil === 'diretoria') distApi.usuarios().then(setUsuarios).catch(() => {});
    if (perfil === 'diretoria') distApi.auditoria().then(setAuditoria).catch(() => {});
  }, []);

  async function publicar(e: React.FormEvent) {
    e.preventDefault(); setErro('');
    try {
      await distApi.publicarRelease({ ...rel, percentual: Number(rel.percentual) });
      setRel({ versao: '', url: '', sha256: '', assinatura: '', assinaturaV2: '', expiraEm: '', notas: '', percentual: '10', lojasPiloto: [] as string[] });
      setReleases(await distApi.releases());
    }
    catch (err) { setErro(err instanceof Error ? err.message : 'Erro ao publicar.'); }
  }
  // Tabela do IBPT: o ZIP baixado no site do IBPT (ou os CSVs de UF). A API confere o arquivo e
  // responde o que entrou; os servidores das lojas baixam a da UF deles sozinhos.
  async function enviarIbpt(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!arquivos.length) return;
    setEnviandoIbpt(true);
    setMsgIbpt(null);
    try {
      const r: any = await distApi.enviarIbpt(arquivos);
      const lista = (r?.importadas ?? []).map((i: any) => `${i.uf} ${i.versao}`).join(', ');
      setMsgIbpt({ ok: true, texto: `Tabela enviada: ${lista}.` });
      setIbpt(await distApi.ibpt());
    } catch (err) {
      setMsgIbpt({ ok: false, texto: err instanceof Error ? err.message : 'Não foi possível enviar a tabela.' });
    } finally {
      setEnviandoIbpt(false);
    }
  }
  // Distribuição escalonada de um release já publicado (percentual, pausar, recolher).
  async function ajustarRelease(r: any, dto: any, confirmacao?: string) {
    if (confirmacao && !confirm(confirmacao)) return;
    setErro('');
    try { await distApi.ajustarRelease(r.id, dto); setReleases(await distApi.releases()); }
    catch (err) { setErro(err instanceof Error ? err.message : 'Erro ao ajustar o release.'); }
  }
  async function rollback(id: string, nome: string) {
    if (!confirm(`Disparar ROLLBACK remoto no edge de "${nome}"?\nO servidor reverte à versão anterior no próximo ciclo (reinicia serviços). Use só se a última atualização causou problema.`)) return;
    try { await distApi.rollbackRemoto(id); setErro(''); alert('Rollback solicitado. O edge executa no próximo ciclo de sync.'); }
    catch (err) { setErro(err instanceof Error ? err.message : 'Erro'); }
  }
  // F3b — liga/desliga a trava de instalação (anti-clone) da loja.
  async function trava(l: any) {
    const novo = !l.reauthAtivo;
    const msg = novo
      ? `LIGAR a trava anti-clone de "${l.nome}"?\nMover o edge p/ outra máquina passará a exigir o código (e-mail).`
      : `DESLIGAR a trava de "${l.nome}"?\nLIBERA a instalação em máquina nova sem 2º fator (o clone deixa de ser bloqueado).`;
    if (!confirm(msg)) return;
    try { await distApi.trava(l.id, novo); setErro(''); await carregar(me.perfil); }
    catch (err) { const m = err instanceof Error ? err.message : 'Erro'; setErro(m); alert(m); }
  }

  // Desvincula a máquina desta loja — escape do 403 "equipamento já vinculado a outra
  // empresa" ao repor/reaproveitar um PC (troca de máquina, máquina de teste).
  async function liberarMaquina(l: any) {
    if (!confirm(`Liberar a máquina de "${l.nome}"?\nDesvincula o PC atual — a PRÓXIMA instalação (desta loja ou de outra na mesma máquina) vincula do zero. O edge da máquina antiga para de sincronizar (token novo na reinstalação). Use ao trocar/reaproveitar o computador.`)) return;
    try { await distApi.liberarMaquina(l.id); setErro(''); await carregar(me.perfil); alert('Máquina liberada. Rode a instalação de novo.'); }
    catch (err) { const m = err instanceof Error ? err.message : 'Erro'; setErro(m); alert(m); }
  }

  // F9 — acessar as CONFIGURAÇÕES da loja em modo suporte (escopado + auditado).
  async function acessarSuporte(id: string, nome: string) {
    const motivo = window.prompt(`Acessar "${nome}" em MODO SUPORTE (acesso de suporte, tudo auditado e visível para a loja).\nMotivo do acesso:`);
    if (motivo === null) return; // cancelou
    try {
      const r: any = await distApi.suporteIniciar(id, motivo || undefined);
      // O token de suporte é um JWT da LOJA — abre o app da loja numa nova aba em modo suporte.
      setToken(r.token);
      window.open('/painel', '_blank');
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao iniciar suporte');
      alert(err instanceof Error ? err.message : 'Erro ao iniciar suporte');
    }
  }

  useEffect(() => {
    if (!getDistToken()) { router.replace('/distribuicao/login'); return; }
    distApi.me().then((u: any) => { setMe(u); carregar(u.perfil); }).catch(() => sair());
  }, [router, sair, carregar]);

  async function resolver(id: string) {
    setTelemetria((l) => (l ?? []).map((t) => (t.id === id ? { ...t, resolvido: true } : t)));
    await distApi.resolverTelemetria(id).catch(() => {});
  }
  async function acaoLicenca(fn: Promise<any>) {
    setErro('');
    try { await fn; setLicencas(await distApi.licencas()); setFrota(await distApi.frota()); }
    catch (err) { setErro(err instanceof Error ? err.message : 'Erro na ação.'); }
  }
  async function criarUsuario(e: React.FormEvent) {
    e.preventDefault(); setErro('');
    try {
      await distApi.criarUsuario(novo);
      setNovo({ nome: '', email: '', senha: '', perfil: 'tecnico' });
      setUsuarios(await distApi.usuarios());
    } catch (err) { setErro(err instanceof Error ? err.message : 'Erro'); }
  }
  async function resolverInteg(id: string, acao: 'conectado' | 'recusado' | 'removido', merchantId?: string) {
    setErro('');
    try {
      await distApi.resolverPedidoIntegracao(id, acao, merchantId ? { merchantId } : undefined);
      setPedidosInteg(await distApi.pedidosIntegracao());
      setModalIfood(null);
    } catch (err) { setErro(err instanceof Error ? err.message : 'Erro'); }
  }

  if (!me) return <div className="grid min-h-screen place-items-center bg-slate-950 text-slate-400">Carregando…</div>;
  const podeTelemetria = me.perfil === 'diretoria' || me.perfil === 'tecnico';
  const ehDiretoria = me.perfil === 'diretoria';
  const podeAgir = me.perfil === 'diretoria' || me.perfil === 'financeiro';
  const abas = [
    { k: 'frota', t: 'Frota' },
    ...(podeTelemetria ? [{ k: 'telemetria', t: 'Telemetria' }] : []),
    { k: 'licencas', t: 'Licenças' },
    ...(podeTelemetria ? [{ k: 'atualizacoes', t: 'Atualizações' }] : []),
    ...(podeTelemetria ? [{ k: 'integracoes', t: `Integrações${(pedidosInteg ?? []).filter((p) => p.status === 'pendente').length ? ` (${(pedidosInteg ?? []).filter((p) => p.status === 'pendente').length})` : ''}` }] : []),
    ...(podeTelemetria ? [{ k: 'dependencias', t: 'Dependências' }] : []),
    // O Mister é da Diretoria; o Técnico abre a aba só com o uso da IA (D-AG-79).
    ...(podeTelemetria ? [{ k: 'mister', t: 'Mister' }] : []),
    // O aplicativo do Mister (App F1, mig 674): liberar cada empresa e ver quantas pessoas usam, só contagens — só a Diretoria.
    ...(ehDiretoria ? [{ k: 'appmister', t: 'App do Mister' }] : []),
    // A avaliação automática do atendente virtual (Q1, mig 543): só a Diretoria — rodar gasta a chave da DMS.
    ...(ehDiretoria ? [{ k: 'atendente', t: 'Atendente' }] : []),
    // O vigia de código (mig 572): os achados, as voltas e a chave dele — Diretoria e Técnico (a chave, só a Diretoria).
    ...(podeTelemetria ? [{ k: 'vigia', t: `Vigia de código${vigiaAtencao ? ` (${vigiaAtencao})` : ''}` }] : []),
    // As regras por cidade dos Vencimentos (fase V3, mig 605): o prazo e a norma que a loja vê — Diretoria e Técnico.
    ...(podeTelemetria ? [{ k: 'regras', t: `Regras por cidade${regrasAConferir ? ` (${regrasAConferir})` : ''}` }] : []),
    // Os avisos para o suporte da DMS (F1.4 parte B): Diretoria e Técnico.
    ...(podeTelemetria ? [{ k: 'avisos', t: 'Avisos' }] : []),
    // O envio da admissão ao eSocial (frente 2 da contratação, mig 585): só a Diretoria — o certificado da DMS assina tudo.
    ...(ehDiretoria ? [{ k: 'esocial', t: 'eSocial' }] : []),
    // O ponto oficial pela Secullum (fase P1, mig 588; PS-10): a situação técnica de cada ligação, só contagens — Diretoria e Técnico.
    ...(podeTelemetria ? [{ k: 'ponto', t: 'Ponto oficial' }] : []),
    // O entregador de fora (EF3): a chave da Lalamove de cada loja, que entra por aqui e nunca volta — Diretoria e Técnico.
    ...(podeTelemetria ? [{ k: 'defora', t: 'Entregador de fora' }] : []),
    ...(ehDiretoria ? [{ k: 'auditoria', t: 'Auditoria' }] : []),
    ...(ehDiretoria ? [{ k: 'usuarios', t: 'Usuários' }] : []),
  ];

  const filtrar = (l: any[]) => l
    .filter((x) => !ocultarTestes || !ehTeste(x))
    .filter((x) => !busca || String(x.nome).toLowerCase().includes(busca.toLowerCase()) || cnpjNaBusca(x.cnpj, busca));
  const filtrarLic = (l: any[]) => filtrar(l).filter((x) => fStatus === 'todas' || statusLic(x).k === fStatus);

  const filtroBar = (comStatus: boolean) => (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome/CNPJ…" className="h-9 w-56 rounded-lg border border-slate-700 bg-slate-950 px-3 outline-none focus:border-amber-500" />
      {comStatus && (
        <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2">
          <option value="todas">Todas licenças</option>
          <option value="valida">Válidas</option>
          <option value="a_vencer">A vencer (≤7d)</option>
          <option value="vencida">Vencidas/bloqueadas</option>
        </select>
      )}
      <label className="flex items-center gap-1.5 text-slate-400"><input type="checkbox" checked={ocultarTestes} onChange={(e) => setOcultarTestes(e.target.checked)} className="h-4 w-4 accent-amber-500" /> ocultar testes (sem CNPJ)</label>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-4 sm:px-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">Regem · Distribuição</p>
          <h1 className="text-lg font-bold">Console de controle</h1>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-slate-300">{me.nome} · <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-amber-300">{PERFIL_LABEL[me.perfil] ?? me.perfil}</span></span>
          <button onClick={ativarMfa} className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:border-emerald-500" title="Ativar verificação em 2 fatores">🔒 2FA</button>
          <button onClick={sair} className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:border-slate-500">Sair</button>
        </div>
      </header>

      {/* As abas quebram a linha (sem rolagem lateral no celular nem com zoom — regra do dono, V45). */}
      <nav className="flex flex-wrap gap-1 border-b border-slate-800 px-4 sm:px-6">
        {abas.map((a) => (
          <button key={a.k} onClick={() => setAba(a.k as any)} className={`border-b-2 px-4 py-2.5 text-sm ${aba === a.k ? 'border-amber-500 text-amber-300' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{a.t}</button>
        ))}
      </nav>
      {erro && <p className="px-6 pt-3 text-sm text-red-400">{erro}</p>}

      <main className="mx-auto max-w-6xl space-y-4 p-6">
        {aba === 'frota' && (
          <section>
            {filtroBar(false)}
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Loja</th><th className="p-3">Edge</th><th className="p-3">Serviços</th><th className="p-3">Disco · banco · backup</th><th className="p-3">Versão</th><th className="p-3">Clientes</th><th className="p-3">Erros</th><th className="p-3">Licença</th><th className="p-3">Último login</th><th className="p-3">Último sinal</th>{podeTelemetria && <th className="p-3"></th>}</tr></thead>
                <tbody>
                  {frota && filtrar(frota).map((l) => (
                    <tr key={l.id} className="border-t border-slate-800/70">
                      <td className="p-3"><div className="font-medium">{l.nome}</div><div className="text-xs text-slate-500">{l.cnpj ? cnpjComMascara(l.cnpj) : '(teste)'}</div></td>
                      <td className="p-3"><span className={online(l.ultimoHeartbeat) ? 'text-emerald-400' : 'text-slate-500'}>● {online(l.ultimoHeartbeat) ? 'online' : 'offline'}</span></td>
                      <td className="p-3">{saudeBadges(l)}</td>
                      <td className="p-3">{infraBadges(l)}</td>
                      <td className="p-3 font-mono text-xs">{l.edgeVersao ?? '—'}</td>
                      <td className="p-3">{l.clientes ?? '—'}</td>
                      <td className="p-3">{l.errosAbertos > 0 ? <span className="rounded bg-red-500/15 px-2 py-0.5 text-xs text-red-400">{l.errosAbertos}</span> : <span className="text-slate-600">0</span>}</td>
                      <td className={`p-3 text-xs ${statusLic(l).cor}`}>{statusLic(l).label}</td>
                      <td className="p-3 text-xs text-slate-500">{quando(l.ultimoLogin)}</td>
                      <td className="p-3 text-xs text-slate-500">{quando(l.ultimoHeartbeat)}</td>
                      {podeTelemetria && <td className="p-3"><div className="flex flex-wrap gap-1.5">
                        <button onClick={() => acessarSuporte(l.id, l.nome)} className="rounded border border-slate-700 px-2 py-1 text-xs text-sky-400 hover:border-sky-500">Suporte</button>
                        {l.edgeVersao && <button onClick={() => rollback(l.id, l.nome)} className="rounded border border-slate-700 px-2 py-1 text-xs text-amber-400 hover:border-amber-500">Rollback</button>}
                        {l.ativacaoId && <button onClick={() => trava(l)} title="Trava de instalação (anti-clone) — liga/desliga" className={`rounded border px-2 py-1 text-xs ${l.reauthAtivo ? 'border-emerald-600 text-emerald-400 hover:border-emerald-400' : 'border-slate-700 text-slate-400 hover:border-slate-500'}`}>{l.reauthAtivo ? '🔒 travado' : '🔓 livre'}</button>}
                        {l.ativacaoId && <button onClick={() => liberarMaquina(l)} title="Desvincular a máquina desta loja (ao trocar/reaproveitar o PC)" className="rounded border border-slate-700 px-2 py-1 text-xs text-rose-400 hover:border-rose-500">Liberar máquina</button>}
                      </div></td>}
                    </tr>
                  ))}
                  {frota && filtrar(frota).length === 0 && <tr><td colSpan={podeTelemetria ? 10 : 9} className="p-6 text-center text-slate-500">Nenhuma loja no filtro.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {aba === 'telemetria' && podeTelemetria && (
          <section className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Loja</th><th className="p-3">Nível</th><th className="p-3">Origem</th><th className="p-3">Mensagem</th><th className="p-3">Ocorr.</th><th className="p-3">Versão</th><th className="p-3">Última</th><th className="p-3"></th></tr></thead>
              <tbody>
                {(telemetria ?? []).map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setDetErro(t)}
                    className={`cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/40 ${t.resolvido ? 'opacity-40' : ''}`}
                  >
                    <td className="p-3">{t.loja ?? '—'}</td>
                    <td className={`p-3 font-semibold ${NIVEL_COR[t.nivel] ?? ''}`}>{t.nivel}</td>
                    <td className="p-3 text-xs text-slate-400">{t.origem}{t.tipo ? ` · ${t.tipo}` : ''}</td>
                    <td className="p-3 max-w-md truncate text-slate-300" title={t.mensagem}>{t.mensagem}</td>
                    <td className="p-3">{t.ocorrencias}</td>
                    <td className="p-3 font-mono text-xs">{t.versao ?? '—'}</td>
                    <td className="p-3 text-xs text-slate-500">{quando(t.ultimoEm)}</td>
                    <td className="p-3">
                      <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => setDetErro(t)} className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:border-sky-500 hover:text-sky-400">Ver</button>
                        {!t.resolvido && <button onClick={() => resolver(t.id)} className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:border-emerald-500 hover:text-emerald-400">Resolver</button>}
                      </div>
                    </td>
                  </tr>
                ))}
                {telemetria && telemetria.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-500">Nenhum erro reportado. 🎉</td></tr>}
              </tbody>
            </table>
          </section>
        )}

        {/* Detalhe do erro de telemetria: mensagem completa, stack e contexto. */}
        {detErro && (
          <button
            type="button"
            aria-label="Fechar detalhe"
            onClick={() => setDetErro(null)}
            className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl cursor-default rounded-2xl border border-slate-700 bg-slate-900 p-6 text-left shadow-2xl"
            >
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className={`font-mono text-xs font-semibold uppercase ${NIVEL_COR[detErro.nivel] ?? ''}`}>
                    {detErro.nivel} · {detErro.origem}{detErro.tipo ? ` · ${detErro.tipo}` : ''}
                  </p>
                  <h3 className="mt-1 font-semibold text-slate-100">{detErro.loja ?? '—'}{detErro.unidade ? ` · ${detErro.unidade}` : ''}</h3>
                </div>
                <button onClick={() => setDetErro(null)} className="rounded-lg border border-slate-700 px-3 py-1 text-sm text-slate-400 hover:text-slate-100">Fechar</button>
              </div>

              <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                <div><dt className="text-slate-500">Ocorrências</dt><dd className="text-slate-200">{detErro.ocorrencias}</dd></div>
                <div><dt className="text-slate-500">Versão</dt><dd className="font-mono text-slate-200">{detErro.versao ?? '—'}</dd></div>
                <div><dt className="text-slate-500">Primeira</dt><dd className="text-slate-200">{quando(detErro.primeiroEm)}</dd></div>
                <div><dt className="text-slate-500">Última</dt><dd className="text-slate-200">{quando(detErro.ultimoEm)}</dd></div>
              </dl>

              <p className="mb-1 text-xs uppercase tracking-wide text-slate-500">Mensagem</p>
              <p className="mb-4 whitespace-pre-wrap break-words rounded-lg bg-slate-950/60 p-3 text-sm text-slate-200">{detErro.mensagem}</p>

              {detErro.stack && (
                <>
                  <p className="mb-1 text-xs uppercase tracking-wide text-slate-500">Stack</p>
                  <pre className="mb-4 max-h-64 overflow-auto rounded-lg bg-slate-950/60 p-3 font-mono text-[11px] leading-relaxed text-slate-400">{detErro.stack}</pre>
                </>
              )}

              {detErro.contexto && Object.keys(detErro.contexto).length > 0 && (
                <>
                  <p className="mb-1 text-xs uppercase tracking-wide text-slate-500">Contexto</p>
                  <pre className="mb-2 max-h-56 overflow-auto rounded-lg bg-slate-950/60 p-3 font-mono text-[11px] leading-relaxed text-slate-400">{JSON.stringify(detErro.contexto, null, 2)}</pre>
                </>
              )}

              {detErro.fingerprint && <p className="text-[11px] text-slate-600">fingerprint: <span className="font-mono">{detErro.fingerprint}</span></p>}

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const txt = [
                      `Loja: ${detErro.loja ?? '—'}${detErro.unidade ? ' · ' + detErro.unidade : ''}`,
                      `Nível: ${detErro.nivel ?? '—'} · Origem: ${detErro.origem ?? '—'}`,
                      `Versão: ${detErro.versao ?? '—'} · Ocorrências: ${detErro.ocorrencias}`,
                      `Primeira: ${quando(detErro.primeiroEm)} · Última: ${quando(detErro.ultimoEm)}`,
                      detErro.fingerprint ? `Fingerprint: ${detErro.fingerprint}` : '',
                      '',
                      `Mensagem:\n${detErro.mensagem ?? ''}`,
                      detErro.stack ? `\nStack:\n${detErro.stack}` : '',
                      detErro.contexto && Object.keys(detErro.contexto).length
                        ? `\nContexto:\n${JSON.stringify(detErro.contexto, null, 2)}`
                        : '',
                    ]
                      .filter((l) => l !== '')
                      .join('\n');
                    navigator.clipboard
                      ?.writeText(txt)
                      .then(() => {
                        setLogCopiado(true);
                        setTimeout(() => setLogCopiado(false), 2000);
                      })
                      .catch(() => {});
                  }}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:border-sky-500 hover:text-sky-400"
                >
                  {logCopiado ? 'Copiado ✓' : '📋 Copiar log'}
                </button>
                {!detErro.resolvido && (
                  <button
                    onClick={(e) => { e.stopPropagation(); resolver(detErro.id); setDetErro(null); }}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:border-emerald-500 hover:text-emerald-400"
                  >
                    Marcar como resolvido
                  </button>
                )}
              </div>
            </div>
          </button>
        )}

        {aba === 'licencas' && (
          <section>
            {filtroBar(true)}
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Loja</th><th className="p-3">Plano</th><th className="p-3">Licença</th><th className="p-3">Validade</th>{podeAgir && <th className="p-3">Ações</th>}</tr></thead>
                <tbody>
                  {licencas && filtrarLic(licencas).map((l) => {
                    const s = statusLic(l);
                    return (
                      <tr key={l.id} className="border-t border-slate-800/70">
                        <td className="p-3"><div className="font-medium">{l.nome}</div><div className="text-xs text-slate-500">{l.cnpj ? cnpjComMascara(l.cnpj) : '(teste)'}</div></td>
                        <td className="p-3">
                          {podeAgir ? (
                            <select value={l.plano} onChange={(e) => acaoLicenca(distApi.mudarPlano(l.id, e.target.value))} className="h-8 rounded border border-slate-700 bg-slate-950 px-2 text-xs">
                              {PLANOS.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                          ) : <span className="text-xs">{l.plano}</span>}
                        </td>
                        <td className={`p-3 text-xs font-semibold ${s.cor}`}>{s.label}</td>
                        <td className="p-3 text-xs text-slate-500">{l.trialAte ? new Date(l.trialAte).toLocaleDateString('pt-BR') : (l.assinaturaStatus ? 'assinatura' : '—')}</td>
                        {podeAgir && (
                          <td className="p-3">
                            <div className="flex gap-1.5">
                              <button onClick={() => { const d = prompt('Liberar/renovar por quantos dias?', '30'); if (d) acaoLicenca(distApi.liberarLicenca(l.id, Number(d))); }} className="rounded border border-slate-700 px-2 py-1 text-xs text-emerald-400 hover:border-emerald-500">Liberar/Renovar</button>
                              {l.status !== 'bloqueado' && <button onClick={() => { if (confirm(`Revogar a licença de "${l.nome}"? A loja fica bloqueada para escrever/sincronizar e as integrações ligadas dela (iFood, 99, Cardápio Web…) são desligadas. O "Liberar/Renovar" religa as mesmas.`)) acaoLicenca(distApi.revogarLicenca(l.id)); }} className="rounded border border-slate-700 px-2 py-1 text-xs text-red-400 hover:border-red-500">Revogar</button>}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {licencas && filtrarLic(licencas).length === 0 && <tr><td colSpan={podeAgir ? 5 : 4} className="p-6 text-center text-slate-500">Nenhuma loja no filtro.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {aba === 'atualizacoes' && podeTelemetria && (
          <section className="space-y-4">
            {ehDiretoria && (
              <form onSubmit={publicar} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                <h2 className="font-bold">Publicar release</h2>
                <p className="mt-1 text-xs text-slate-400">Gere o pacote e as assinaturas com <code>edge/publicar.ps1</code> (depois <code>-SoAssinar -Url</code>) e cole aqui. A API confere as assinaturas antes de publicar. Cada loja recebe a MAIOR versão liberada para ela; o gestor instala ou agenda pela tela Servidor.</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <input required placeholder="Versão (ex.: 1.1.6)" value={rel.versao} onChange={(e) => setRel({ ...rel, versao: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm" />
                  <input required placeholder="SHA-256 do .zip" value={rel.sha256} onChange={(e) => setRel({ ...rel, sha256: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm font-mono" />
                  <input required placeholder="URL do .zip (https)" value={rel.url} onChange={(e) => setRel({ ...rel, url: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm sm:col-span-2" />
                  <input required placeholder="Assinatura v1 (EDGE_UPDATE_SIG)" value={rel.assinatura} onChange={(e) => setRel({ ...rel, assinatura: e.target.value.trim() })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm font-mono sm:col-span-2" />
                  <input required placeholder="Assinatura v2 (EDGE_UPDATE_SIG_V2)" value={rel.assinaturaV2} onChange={(e) => setRel({ ...rel, assinaturaV2: e.target.value.trim() })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm font-mono sm:col-span-2" />
                  <input required placeholder="Validade da v2 (EDGE_UPDATE_EXPIRA, ex.: 2027-03-17T12:00:00.000Z)" value={rel.expiraEm} onChange={(e) => setRel({ ...rel, expiraEm: e.target.value.trim() })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm font-mono sm:col-span-2" />
                  <label className="flex flex-col gap-1 text-xs text-slate-400">
                    Lojas que recebem (%) — as piloto recebem sempre
                    <input type="number" min={0} max={100} step={1} required value={rel.percentual} onChange={(e) => setRel({ ...rel, percentual: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm font-mono" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-400">
                    Lojas piloto (Ctrl+clique para várias)
                    <select multiple value={rel.lojasPiloto} onChange={(e) => setRel({ ...rel, lojasPiloto: Array.from(e.target.selectedOptions).map((o) => o.value) })} className="min-h-[5.5rem] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-sm">
                      {(licencas ?? []).map((l: any) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                    </select>
                  </label>
                  <input placeholder="Notas (o que muda)" value={rel.notas} onChange={(e) => setRel({ ...rel, notas: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm sm:col-span-2" />
                </div>
                <button type="submit" className="mt-3 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400">Publicar release</button>
              </form>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <caption className="sr-only">Releases publicados e a distribuição de cada um</caption>
                <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Versão</th><th className="p-3">Distribuição</th><th className="p-3">Servidores na versão</th><th className="p-3">Notas</th><th className="p-3">Quando</th>{ehDiretoria && <th className="p-3">Ações</th>}</tr></thead>
                <tbody>
                  {(releases ?? []).map((r, i) => (
                    <tr key={r.id ?? i} className="border-t border-slate-800/70 align-top">
                      <td className="p-3 font-mono">
                        {r.versao}
                        {r.assinadaV2 ? <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">assinada</span>
                          : <span className="ml-2 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">{r.assinada ? 'só v1' : 'sem assinatura'}</span>}
                      </td>
                      <td className="p-3 text-xs">
                        {r.recolhido ? <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">recolhido</span>
                          : r.pausado ? <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">pausado em {r.percentual ?? 100}%</span>
                          : <span className="font-mono text-slate-300">{r.percentual ?? 100}%</span>}
                        {(r.lojasPiloto?.length ?? 0) > 0 && <span className="ml-2 text-slate-500">+ {r.lojasPiloto.length} piloto(s)</span>}
                        {r.expiraEm && <div className="mt-1 text-[11px] text-slate-500">assinatura vale até {quando(r.expiraEm)}</div>}
                      </td>
                      <td className="p-3 font-mono text-xs text-slate-300">{r.servidoresNaVersao != null ? `${r.servidoresNaVersao} de ${r.servidoresAtivos}` : '—'}</td>
                      <td className="p-3 text-slate-400">{r.notas ?? '—'}</td>
                      <td className="p-3 text-xs text-slate-500">{quando(r.publicadoEm)}<div>{r.publicadoPor ?? ''}</div></td>
                      {ehDiretoria && (
                        <td className="p-3">
                          {r.id && !r.recolhido && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input aria-label={`Percentual do release ${r.versao}`} type="number" min={0} max={100} value={pctEdit[r.id] ?? String(r.percentual ?? 100)} onChange={(e) => setPctEdit({ ...pctEdit, [r.id]: e.target.value })} className="h-8 w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs font-mono" />
                              <button type="button" onClick={() => ajustarRelease(r, { percentual: Number(pctEdit[r.id] ?? r.percentual ?? 100) })} className="rounded-lg border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800">Aplicar %</button>
                              <button type="button" onClick={() => ajustarRelease(r, { pausado: !r.pausado })} className="rounded-lg border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800">{r.pausado ? 'Retomar' : 'Pausar'}</button>
                              <button type="button" onClick={() => ajustarRelease(r, { recolhido: true }, `Recolher a versão ${r.versao}?\nNinguém mais recebe; quem já instalou vê o aviso para atualizar ou reverter. Para corrigir, publique uma versão MAIOR.`)} className="rounded-lg border border-rose-800 px-2 py-1 text-xs text-rose-300 hover:bg-rose-950">Recolher</button>
                            </div>
                          )}
                          {r.recolhido && (
                            <button type="button" onClick={() => ajustarRelease(r, { recolhido: false })} className="rounded-lg border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800">Reativar</button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {releases && releases.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">Nenhum release publicado (vale a variável do serviço regem-api no Dokploy).</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-2xl">
                  <h2 className="font-bold">Tabela IBPT</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Valor aproximado dos tributos no cupom (Lei 12.741). Sai versão nova todo mês: baixe o ZIP no site
                    De Olho no Imposto, do IBPT, e envie aqui como veio. Os servidores das lojas baixam a do estado
                    deles sozinhos. Com a tabela vencida, o cupom sai sem os valores.
                  </p>
                </div>
                <label className={`cursor-pointer rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 focus-within:ring-2 focus-within:ring-amber-300 ${enviandoIbpt ? 'pointer-events-none opacity-60' : ''}`}>
                  {enviandoIbpt ? 'Enviando…' : 'Enviar tabela do IBPT'}
                  <input type="file" accept=".zip,.csv" multiple className="sr-only" onChange={enviarIbpt} disabled={enviandoIbpt} />
                </label>
              </div>
              {msgIbpt && (
                <p role="status" className={`mt-3 text-sm ${msgIbpt.ok ? 'text-emerald-400' : 'text-rose-300'}`}>{msgIbpt.texto}</p>
              )}
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-sm">
                  <caption className="sr-only">Tabela do IBPT por estado: versão vigente, validade, situação e próxima versão</caption>
                  <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400">
                    <tr><th className="p-3">UF</th><th className="p-3">Lojas</th><th className="p-3">Vigente</th><th className="p-3">Vale até</th><th className="p-3">Situação</th><th className="p-3">Próxima</th><th className="p-3">Enviada</th></tr>
                  </thead>
                  <tbody>
                    {(ibpt ?? []).map((s) => (
                      <tr key={s.uf} className="border-t border-slate-800/70">
                        <td className="p-3 font-mono">{s.uf}</td>
                        <td className="p-3 font-mono text-xs text-slate-300">{s.lojas}</td>
                        <td className="p-3 font-mono text-xs">{s.vigente ? `${s.vigente.versao} · ${s.vigente.chave}` : '—'}</td>
                        <td className="p-3 font-mono text-xs text-slate-300">{s.vigente ? dataBr(s.vigente.vigenciaFim) : '—'}</td>
                        <td className="p-3">{seloIbpt(s)}</td>
                        <td className="p-3 font-mono text-xs text-slate-400">{s.proxima ? `${s.proxima.versao} a partir de ${dataBr(s.proxima.vigenciaInicio)}` : '—'}</td>
                        <td className="p-3 text-xs text-slate-500">{s.vigente ? quando(s.vigente.importadaEm) : '—'}<div>{s.vigente?.importadaPor ?? ''}</div></td>
                      </tr>
                    ))}
                    {ibpt && ibpt.length === 0 && (
                      <tr><td colSpan={7} className="p-6 text-center text-slate-500">Nenhuma tabela enviada ainda e nenhuma loja com fiscal configurado.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {aba === 'integracoes' && podeTelemetria && (() => {
          const canaisPresentes = Array.from(new Set((pedidosInteg ?? []).map((p) => p.canal))).sort();
          const statusPossiveis = ['pendente', 'conectado', 'recusado', 'pendente_remocao', 'removido'];
          const pedidosFiltrados = (pedidosInteg ?? [])
            .filter((p) => fCanal === 'todos' || p.canal === fCanal)
            .filter((p) => fStatusInteg === 'todos' || (p.status ?? '') === fStatusInteg)
            .filter(
              (p) =>
                !buscaInteg ||
                String(p.loja ?? '').toLowerCase().includes(buscaInteg.toLowerCase()) ||
                cnpjNaBusca(p.cnpj, buscaInteg),
            );
          return (
          <section className="space-y-3">
            <p className="text-xs text-slate-400">
              Integrações das lojas — pedidos a conectar e as já ativas. A loja solicita (ex.: iFood) e a
              distribuição finaliza no Portal de Integração do canal; depois marque como conectado.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={buscaInteg}
                onChange={(e) => setBuscaInteg(e.target.value)}
                placeholder="Buscar loja ou CNPJ"
                className="w-full max-w-[220px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 placeholder:text-slate-500"
              />
              <select value={fCanal} onChange={(e) => setFCanal(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-200">
                <option value="todos">Todos os canais</option>
                {canaisPresentes.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={fStatusInteg} onChange={(e) => setFStatusInteg(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-200">
                <option value="todos">Todos os status</option>
                {statusPossiveis.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <span className="text-xs text-slate-500">{pedidosFiltrados.length} de {(pedidosInteg ?? []).length}</span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr>
                  <th className="p-3">Loja</th><th className="p-3">Canal</th><th className="p-3">Token</th>
                  <th className="p-3">Status</th><th className="p-3">Solicitado</th><th className="p-3">Ação</th>
                </tr></thead>
                <tbody>
                  {pedidosFiltrados.map((p) => (
                    <tr key={p.integracaoId} className="border-t border-slate-800/70">
                      <td className="p-3">{p.loja}<div className="text-[11px] text-slate-500">{cnpjComMascara(p.cnpj)}</div></td>
                      <td className="p-3 uppercase text-slate-300">{p.canal}</td>
                      <td className="p-3">
                        <button
                          onClick={() => { navigator.clipboard.writeText(p.token ?? ''); }}
                          title="Copiar token"
                          className="max-w-[180px] truncate rounded bg-slate-800 px-2 py-1 font-mono text-[11px] text-slate-300 hover:bg-slate-700"
                        >{p.token ? `${String(p.token).slice(0, 10)}…  copiar` : '—'}</button>
                      </td>
                      <td className="p-3">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] ${p.status === 'pendente' ? 'bg-amber-500/15 text-amber-400' : p.status === 'conectado' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-700 text-slate-400'}`}>{p.status}</span>
                      </td>
                      <td className="p-3 text-xs text-slate-500">{quando(p.solicitadoEm)}</td>
                      <td className="p-3">
                        {p.status === 'pendente' ? (
                          <div className="flex gap-1.5">
                            {p.canal === 'ifood' ? (
                              <button onClick={() => setModalIfood({ id: p.integracaoId, loja: p.loja, merchant: '' })} className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400">Preencher e conectar</button>
                            ) : (
                              <button onClick={() => resolverInteg(p.integracaoId, 'conectado')} className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400">Marcar conectado</button>
                            )}
                            <button onClick={() => resolverInteg(p.integracaoId, 'recusado')} className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800">Recusar</button>
                          </div>
                        ) : p.status === 'pendente_remocao' ? (
                          <button onClick={() => resolverInteg(p.integracaoId, 'removido')} className="rounded-lg border border-amber-600 px-2.5 py-1 text-xs font-semibold text-amber-400 hover:bg-amber-500/10">Confirmar remoção</button>
                        ) : (
                          <span className="text-[11px] text-slate-500">{p.conectadoPor ? `por ${p.conectadoPor}` : ''} {p.conectadoEm ? quando(p.conectadoEm) : ''}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {pedidosInteg && pedidosFiltrados.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">{(pedidosInteg.length ? 'Nenhuma integração para esse filtro.' : 'Nenhuma integração ainda.')}</td></tr>}
                </tbody>
              </table>
            </div>

            {/* Tokens de integração por loja (trilha C) — só Diretoria. */}
            {ehDiretoria && <TokensIntegracao empresas={frota ?? []} />}

            {/* O que a porta das sugestões ao Mister recusou (mig 671) — só Diretoria: só contagens, por produto e motivo. */}
            {ehDiretoria && <SugestoesRecusadas />}

            {/* iFood pelo Orzuni (mig 370) — só Diretoria: a ligação de cada loja, a liberação e os envios. */}
            {ehDiretoria && <IfoodPeloOrzuni empresas={frota ?? []} />}

            {/* Preço e pausa na 99 (mig 401/402) — só Diretoria: a liberação da empresa e os envios à 99. */}
            {ehDiretoria && <PrecosNa99 empresas={frota ?? []} />}

            {/* Conferir com os apps (mig 405) — só Diretoria: a liberação da empresa e a última leitura de cada loja. */}
            {ehDiretoria && <ConferirComOsApps empresas={frota ?? []} />}

            {modalIfood && (
              <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setModalIfood(null)}>
                <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-5" onClick={(e) => e.stopPropagation()}>
                  <h3 className="font-semibold text-slate-100">Finalizar integração iFood</h3>
                  <p className="mt-1 text-xs text-slate-400">Loja: <strong className="text-slate-200">{modalIfood.loja}</strong>. Depois que o cliente autorizar a loja no Portal do Parceiro, pegue o <strong>Merchant ID</strong> (UUID da loja) no Portal do Desenvolvedor e cole abaixo. Client ID/Secret são globais da Regem (env).</p>
                  <label htmlFor="distribuicao-ifood-merchant" className="mt-3 block text-[11px] text-slate-400">Merchant ID (ID da loja no iFood)</label>
                  <input
                    id="distribuicao-ifood-merchant"
                    autoFocus
                    value={modalIfood.merchant}
                    onChange={(e) => setModalIfood((m) => (m ? { ...m, merchant: e.target.value } : m))}
                    placeholder="ex.: 1a2b3c4d-5e6f-..."
                    className="mt-1 h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 font-mono text-sm outline-none focus:border-emerald-500"
                  />
                  <div className="mt-4 flex justify-end gap-2">
                    <button onClick={() => setModalIfood(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800">Cancelar</button>
                    <button
                      disabled={!modalIfood.merchant.trim()}
                      onClick={() => resolverInteg(modalIfood.id, 'conectado', modalIfood.merchant.trim())}
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                    >Conectar e ativar</button>
                  </div>
                </div>
              </div>
            )}
          </section>
          );
        })()}

        {aba === 'mister' && ehDiretoria && <MisterNoConsole />}
        {aba === 'mister' && !ehDiretoria && podeTelemetria && <UsoDaIaNoConsole />}
        {aba === 'appmister' && ehDiretoria && <AppDoMisterNoConsole />}
        {aba === 'atendente' && ehDiretoria && (
          <>
            <AvaliacaoDoAtendente />
            <UsoDoAtendente />
          </>
        )}
        {aba === 'dependencias' && podeTelemetria && <DependenciasNoConsole />}
        {aba === 'vigia' && podeTelemetria && <VigiaCodigoNoConsole ehDiretoria={ehDiretoria} aoContar={setVigiaAtencao} />}
        {aba === 'regras' && podeTelemetria && <RegrasPorCidadeNoConsole aoContar={setRegrasAConferir} />}
        {aba === 'avisos' && podeTelemetria && <AvisosNoConsole />}
        {aba === 'esocial' && ehDiretoria && <EsocialNoConsole />}
        {aba === 'ponto' && podeTelemetria && <PontoOficialNoConsole />}
        {aba === 'defora' && podeTelemetria && <LalamoveNoConsole />}

        {aba === 'auditoria' && ehDiretoria && (
          <section className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/60 text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Quando</th><th className="p-3">Usuário</th><th className="p-3">Perfil</th><th className="p-3">Ação</th><th className="p-3">Alvo</th><th className="p-3">IP</th></tr></thead>
              <tbody>
                {(auditoria ?? []).map((a, i) => (
                  <tr key={i} className="border-t border-slate-800/70">
                    <td className="p-3 text-xs text-slate-500">{quando(a.criadoEm)}</td>
                    <td className="p-3">{a.usuario ?? '—'}</td>
                    <td className="p-3 text-xs text-slate-400">{a.perfil ?? '—'}</td>
                    <td className="p-3 text-amber-300">{a.acao}</td>
                    <td className="p-3 text-xs text-slate-500">{a.alvo ?? '—'}</td>
                    <td className="p-3 text-xs text-slate-500">{a.ip ?? '—'}</td>
                  </tr>
                ))}
                {auditoria && auditoria.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-500">Sem ações registradas.</td></tr>}
              </tbody>
            </table>
          </section>
        )}

        {aba === 'usuarios' && ehDiretoria && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="font-bold">Usuários da distribuição</h2>
            <form onSubmit={criarUsuario} className="mt-3 grid gap-2 sm:grid-cols-5">
              <input required placeholder="Nome" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm" />
              <input required type="email" placeholder="E-mail" value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm sm:col-span-2" />
              <input required type="password" autoComplete="new-password" placeholder="Senha (mín. 8)" value={novo.senha} onChange={(e) => setNovo({ ...novo, senha: e.target.value })} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm" />
              <div className="flex gap-2">
                <select value={novo.perfil} onChange={(e) => setNovo({ ...novo, perfil: e.target.value })} className="h-9 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm"><option value="tecnico">Técnico</option><option value="financeiro">Financeiro</option><option value="diretoria">Diretoria</option></select>
                <button type="submit" className="rounded-lg bg-amber-500 px-3 text-sm font-semibold text-slate-950 hover:bg-amber-400">+</button>
              </div>
            </form>
            <div className="mt-4 space-y-1.5">
              {(usuarios ?? []).map((u) => (
                <div key={u.id} className="flex items-center justify-between rounded-lg border border-slate-800 px-3 py-2 text-sm">
                  <span>{u.nome} <span className="text-slate-500">· {u.email}</span></span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-amber-300">{PERFIL_LABEL[u.perfil] ?? u.perfil}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

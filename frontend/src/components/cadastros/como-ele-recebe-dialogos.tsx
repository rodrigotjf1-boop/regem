'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import { cnpjValido, emailValido, mascaraCnpj, mascaraTelefone, telefoneValido } from '@/lib/br';
import {
  corpoDoRecebe,
  faltaNoRecebe,
  pedeAContaNova,
  recebeDoServidor,
  semChaveParaDigitar,
  TIPOS_DO_PIX,
  type ComoRecebe,
  type FormularioDeRecebe,
} from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, ComTelefone, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

// AS DUAS MUDANÇAS NO CADASTRO DO FORNECEDOR QUE PEDEM O PIN DE APROVAÇÃO (CB-7): "Mudar como ele recebe" (o CNPJ, a conta e o Pix: só o
// presidente, com a marca de que ligou no número que já estava aqui) e "Mudar o telefone ou o e-mail" (também o gerente). A conta e a
// chave Pix nunca voltam inteiras do servidor: em branco, ficam as de hoje.

interface Props {
  f: ComoRecebe;
  aoFechar: () => void;
  /** Mudou: o cadastro como o servidor devolveu. */
  aoMudar: (novo: ComoRecebe) => void;
  /** O cadastro mudou por outra pessoa, ou não existe mais: ler de novo. */
  aoReler: () => void;
}

const PEDE_RELER = new Set(['FORNECEDOR_MUDOU', 'FORNECEDOR_NAO_ENCONTRADO']);
const semResposta = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/** Manda a mudança e trata cada resposta: deu certo, era do PIN, o cadastro mudou, ou a resposta não chegou. */
function useMudanca({ aoFechar, aoMudar, aoReler }: Props, p: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async (chamar: () => Promise<ComoRecebe>, feito: string) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p.setAviso('');
    try {
      const novo = await chamar();
      toast.success(feito);
      aoMudar(novo);
      aoFechar();
    } catch (e) {
      if (p.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoReler();
        aoFechar();
        return;
      }
      setErro(`${handleApiError(e, 'Não consegui falar com o Regem.')}${semResposta(e) ? ' Digite o PIN e salve de novo: a mudança não entra duas vezes.' : ''}`);
    } finally {
      p.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

function Quadro({ titulo, p, pronto, m, falta, aoFechar, aoSalvar, children }: { titulo: string; p: PinAberto; pronto: boolean; m: ReturnType<typeof useMudanca>; falta: string | null; aoFechar: () => void; aoSalvar: () => void; children: React.ReactNode }) {
  if (p.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={m.enviando} onClick={aoFechar}>
            {p.semPin ? 'Agora não' : 'Voltar'}
          </Button>
          {p.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || m.enviando} onClick={aoSalvar}>
              {m.enviando ? 'Um instante…' : 'Salvar com o PIN'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {children}
        {falta && p.pin.length > 0 && (
          <p className={`break-words text-xs ${texto2}`} role="status">
            {falta}
          </p>
        )}
        {m.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {m.erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

function Dica({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className={`break-words text-xs ${texto2}`}>
      {children}
    </p>
  );
}

/** Antes de mudar, a pessoa liga: a faixa diz para quem, e o número é o que já estava aqui. */
function LigueAntes({ f }: { f: ComoRecebe }) {
  const { telefone, quemAtende } = f.contato;
  const nunca = 'Nunca no número da mensagem, do e-mail ou do boleto que pediu a mudança: "a conta mudou" é o jeito mais comum do golpe com fornecedor.';
  return telefone ? (
    <Faixa tom="aviso" titulo="Antes de mudar, ligue para ele no número que já está aqui">
      <ComTelefone texto={telefone} />
      {quemAtende ? `, de ${quemAtende}` : ''}. {nunca}
    </Faixa>
  ) : (
    <Faixa tom="aviso" titulo="Antes de mudar, fale com ele por um contato que você já tinha">
      Este cadastro não tem telefone. {nunca}
    </Faixa>
  );
}

export function DialogoDeMudarComoRecebe(props: Props) {
  const { f, aoFechar } = props;
  const antes = f.formulario;
  const p = usePin(apiContas.pinDoFornecedor);
  const m = useMudanca(props, p);
  const [v, setV] = useState<FormularioDeRecebe | null>(() => (antes ? recebeDoServidor(antes) : null));
  if (!antes || !v) return null;
  const mudar = (campos: Partial<FormularioDeRecebe>) => setV((a) => (a ? { ...a, ...campos } : a));
  const cnpjRuim = !!v.cnpj.trim() && !cnpjValido(v.cnpj);
  const falta = cnpjRuim ? 'Confira o CNPJ.' : faltaNoRecebe(v, antes);
  const pronto = !falta && p.completo && !p.travado;
  const salvar = () => {
    if (pronto) void m.mandar(() => apiContas.mudarComoRecebe(f.id, corpoDoRecebe(v, f.versao, p.pin)), 'Mudado. A partir de agora, cada cobrança dele é comparada com estes dados.');
  };
  const chaveDeHoje = v.pixTipo === antes.pixTipo ? antes.pix : null;
  return (
    <Quadro titulo="Mudar como ele recebe" p={p} pronto={pronto} m={m} falta={falta} aoFechar={aoFechar} aoSalvar={salvar}>
      <LigueAntes f={f} />
      <div className="space-y-1">
        <Label htmlFor="recebe-cnpj">CNPJ</Label>
        <Input id="recebe-cnpj" value={v.cnpj} autoComplete="off" className="font-mono" placeholder="00.000.000/0000-00" onChange={(e) => mudar({ cnpj: mascaraCnpj(e.target.value) })} data-foco-inicial />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="recebe-banco">Banco</Label>
          <Input
            id="recebe-banco"
            inputMode="numeric"
            autoComplete="off"
            className="font-mono"
            value={v.banco}
            onChange={(e) => mudar({ banco: e.target.value.replace(/\D/g, '').slice(0, 3) })}
            aria-describedby="recebe-banco-dica"
          />
          <Dica id="recebe-banco-dica">Os 3 números do banco.</Dica>
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="recebe-agencia">Agência</Label>
          <Input id="recebe-agencia" autoComplete="off" className="font-mono" maxLength={10} value={v.agencia} onChange={(e) => mudar({ agencia: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="recebe-conta">Conta, com o dígito</Label>
        <Input id="recebe-conta" autoComplete="off" className="font-mono" maxLength={20} value={v.conta} placeholder="Ex.: 12345-6" onChange={(e) => mudar({ conta: e.target.value })} aria-describedby={antes.conta ? 'recebe-conta-dica' : undefined} />
        {antes.conta && <Dica id="recebe-conta-dica">{pedeAContaNova(v, antes) ? 'O banco ou a agência mudou: digite a conta nova.' : `A de hoje é a ${antes.conta}. Em branco, ela continua.`}</Dica>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="recebe-pix-tipo">Tipo da chave Pix</Label>
        <Select id="recebe-pix-tipo" value={v.pixTipo} onChange={(e) => mudar({ pixTipo: e.target.value, pix: '' })} aria-describedby={v.pixTipo === 'cnpj' ? 'recebe-pix-tipo-dica' : undefined}>
          <option value="">Não informado</option>
          {TIPOS_DO_PIX.map((t) => (
            <option key={t.v} value={t.v}>
              {t.rotulo}
            </option>
          ))}
        </Select>
        {v.pixTipo === 'cnpj' && <Dica id="recebe-pix-tipo-dica">A chave é o próprio CNPJ dele.</Dica>}
      </div>
      {!semChaveParaDigitar(v.pixTipo) && (
        <div className="space-y-1">
          <Label htmlFor="recebe-pix">Chave Pix</Label>
          <Input id="recebe-pix" autoComplete="off" maxLength={80} value={v.pix} onChange={(e) => mudar({ pix: e.target.value })} aria-describedby={chaveDeHoje ? 'recebe-pix-dica' : undefined} />
          {chaveDeHoje && <Dica id="recebe-pix-dica">A de hoje é {chaveDeHoje}. Em branco, ela continua.</Dica>}
        </div>
      )}
      <Marca id="recebe-liguei" marcada={v.liguei} aoMudar={(liguei) => mudar({ liguei })}>
        <ComTelefone texto={antes.marca} />
      </Marca>
      <div className="space-y-1">
        <Label htmlFor="recebe-falou">Com quem você falou</Label>
        <Input id="recebe-falou" value={v.falouCom} maxLength={80} autoComplete="off" onChange={(e) => mudar({ falouCom: e.target.value })} />
      </div>
      <BlocoDoPin p={p} id="recebe-pin" oQue="Mudar como ele recebe" aoConfirmar={salvar} />
      <p className={`break-words text-xs ${texto2}`}>As contas abertas com os dados de antes voltam para &quot;A conferir&quot;, e a que não confere com os novos fica segurada. Todo presidente recebe o aviso.</p>
    </Quadro>
  );
}

export function DialogoDeMudarOContato(props: Props) {
  const { f, aoFechar } = props;
  const p = usePin(apiContas.pinDoFornecedor);
  const m = useMudanca(props, p);
  const [telefone, setTelefone] = useState(f.contato.telefone ?? '');
  const [email, setEmail] = useState(f.contato.email ?? '');
  const falta = telefone.trim() && !telefoneValido(telefone) ? 'Confira o telefone: o DDD e o número.' : email.trim() && !emailValido(email) ? 'Confira o e-mail.' : null;
  const pronto = !falta && p.completo && !p.travado;
  const salvar = () => {
    if (pronto) void m.mandar(() => apiContas.mudarContato(f.id, { telefone: telefone.trim(), email: email.trim(), versao: f.versao, pin: p.pin }), 'Salvo. É este o número que se usa para conferir uma cobrança dele.');
  };
  return (
    <Quadro titulo="Mudar o telefone ou o e-mail" p={p} pronto={pronto} m={m} falta={falta} aoFechar={aoFechar} aoSalvar={salvar}>
      <p>
        O telefone é o número que o Mister manda você ligar para conferir um boleto. Quem troca o telefone por um falso faz a conferência cair no golpista. Por isso, mudar pede o PIN de aprovação.
      </p>
      <div className="space-y-1">
        <Label htmlFor="contato-telefone">Telefone</Label>
        <Input id="contato-telefone" type="tel" inputMode="tel" autoComplete="off" value={telefone} placeholder="(00) 00000-0000" onChange={(e) => setTelefone(mascaraTelefone(e.target.value))} data-foco-inicial />
      </div>
      <div className="space-y-1">
        <Label htmlFor="contato-email">E-mail</Label>
        <Input id="contato-email" type="email" inputMode="email" autoComplete="off" maxLength={120} value={email} placeholder="contato@fornecedor.com" onChange={(e) => setEmail(e.target.value)} />
      </div>
      <BlocoDoPin p={p} id="contato-pin" oQue="Mudar o telefone ou o e-mail" aoConfirmar={salvar} />
      <p className={`break-words text-xs ${texto2}`}>O presidente e o gerente mudam, cada um com o seu PIN. A mudança fica escrita em &quot;O que mudou&quot;.</p>
    </Quadro>
  );
}

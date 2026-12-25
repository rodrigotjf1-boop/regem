'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import {
  CANAIS,
  corpoDeQuemCobra,
  corpoDeTodoMes,
  faltaEmQuemCobra,
  faltaEmTodoMes,
  QUEM_COBRA_EM_BRANCO,
  TODO_MES_EM_BRANCO,
  type ContaDeTodoMes,
  type FormularioDeQuemCobra,
  type FormularioDeTodoMes,
  type LinhaDeQuemCobra,
  type Nomeado,
} from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { BOTAO_DO_PE, Marca } from './pecas';
import { BlocoDoPin, usePin } from './pin';

// OS DOIS DIÁLOGOS DOS AJUSTES DAS CONTAS: "Incluir quem cobra" / "Mudar" (com o PIN de aprovação, CB-14: é essa linha que decide o que
// fica segurado) e a conta de todo mês (sem PIN: ali não se diz quem recebe, só o que o Regem espera chegar).

const semResposta = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

function Erro({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
      {children}
    </p>
  );
}

const A_LINHA_MUDOU = new Set(['LINHA_MUDOU', 'LINHA_NAO_ENCONTRADA', 'LINHA_DA_DMS']);

export function DialogoDeQuemCobra({ linha, aoFechar, aoGravar }: { linha: LinhaDeQuemCobra | null; aoFechar: () => void; aoGravar: () => void }) {
  const p = usePin(apiContas.pin);
  const [f, setF] = useState<FormularioDeQuemCobra>(() => (linha?.formulario ? { ...linha.formulario, canal: linha.formulario.canal ?? '' } : QUEM_COBRA_EM_BRANCO));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mudar = (campos: Partial<FormularioDeQuemCobra>) => setF((a) => ({ ...a, ...campos }));
  const falta = faltaEmQuemCobra(f);
  const pronto = !falta && p.completo && !p.travado;

  const salvar = async () => {
    if (!pronto || enviando) return;
    setEnviando(true);
    setErro('');
    p.setAviso('');
    try {
      if (linha) await apiContas.mudarQuemCobra(linha.id, corpoDeQuemCobra(f, p.pin, linha.versao));
      else await apiContas.incluirQuemCobra(corpoDeQuemCobra(f, p.pin));
      toast.success('Salvo. A partir de agora, a cobrança dele que chegar por outro caminho fica segurada.', 7000);
      aoGravar();
      aoFechar();
    } catch (e) {
      if (p.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && A_LINHA_MUDOU.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoGravar();
        aoFechar();
        return;
      }
      setErro(`${handleApiError(e, 'Não consegui falar com o Regem.')}${semResposta(e) ? ' Digite o PIN e salve de novo: a linha não entra duas vezes.' : ''}`);
    } finally {
      p.setPin('');
      setEnviando(false);
    }
  };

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
      titulo={linha ? `Mudar: ${linha.nome}` : 'Incluir quem cobra'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || enviando} onClick={() => void salvar()}>
              {enviando ? 'Um instante…' : 'Salvar com o PIN'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <Label htmlFor="quem-nome">Quem cobra</Label>
          <Input id="quem-nome" value={f.nome} maxLength={80} autoComplete="off" placeholder="Ex.: Associação do condomínio" onChange={(e) => mudar({ nome: e.target.value })} data-foco-inicial />
        </div>
        <div className="space-y-1">
          <Label htmlFor="quem-banco">Banco do boleto (opcional)</Label>
          <Input
            id="quem-banco"
            inputMode="numeric"
            autoComplete="off"
            className="font-mono"
            value={f.banco}
            onChange={(e) => mudar({ banco: e.target.value.replace(/\D/g, '').slice(0, 3) })}
            aria-describedby="quem-banco-dica"
          />
          <p id="quem-banco-dica" className={`break-words text-xs ${texto2}`}>
            Os 3 primeiros números do boleto dele. Em branco, o Regem não confere o banco.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="quem-canal">Por onde cobra</Label>
          <Select id="quem-canal" value={f.canal} onChange={(e) => mudar({ canal: e.target.value })}>
            {!f.canal && <option value="">Escolha</option>}
            {CANAIS.map((c) => (
              <option key={c.v} value={c.v}>
                {c.rotulo}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="quem-nunca">O que ele nunca faz (opcional)</Label>
          <Input id="quem-nunca" value={f.nunca} maxLength={200} autoComplete="off" placeholder="Ex.: nunca cobra por Pix" onChange={(e) => mudar({ nunca: e.target.value })} aria-describedby="quem-nunca-dica" />
          <p id="quem-nunca-dica" className={`break-words text-xs ${texto2}`}>
            Diga o caminho: mensagem, telefone, e-mail, Pix ou correio. A cobrança que vier por ele fica segurada.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="quem-sabe">Como você sabe (opcional)</Label>
          <Input id="quem-sabe" value={f.comoSabe} maxLength={200} autoComplete="off" placeholder="Ex.: combinado com o vendedor, ou o endereço da regra" onChange={(e) => mudar({ comoSabe: e.target.value })} />
        </div>
        <BlocoDoPin p={p} id="quem-pin" oQue="Mudar quem cobra" aoConfirmar={() => void salvar()} />
        {falta && p.pin.length > 0 && (
          <p className={`break-words text-xs ${texto2}`} role="status">
            {falta}
          </p>
        )}
        {erro && <Erro>{erro}</Erro>}
      </div>
    </Dialogo>
  );
}

const DIAS = Array.from({ length: 31 }, (_, i) => String(i + 1));

/** `conta`: a que já está na lista, para mudar o dia e se ela corta a loja (o nome e a loja são os dela). */
export function DialogoDeTodoMes({ conta, lojas, aoFechar, aoGravar }: { conta: ContaDeTodoMes | null; lojas: readonly Nomeado[]; aoFechar: () => void; aoGravar: () => void }) {
  const [f, setF] = useState<FormularioDeTodoMes>(() =>
    conta ? { nome: conta.nome, lojaId: conta.lojaId, dia: conta.dia ? String(conta.dia) : '', corta: conta.corta } : { ...TODO_MES_EM_BRANCO, lojaId: lojas.length === 1 ? lojas[0].id : '' },
  );
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mudar = (campos: Partial<FormularioDeTodoMes>) => setF((a) => ({ ...a, ...campos }));
  const falta = faltaEmTodoMes(f, lojas.length > 1);

  const salvar = async () => {
    if (falta || enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const r = await apiContas.incluirDeTodoMes(corpoDeTodoMes(f));
      toast.success(conta ? 'Salvo.' : r.jaEstava ? 'Ela já estava na lista: mudei o dia e se ela corta a loja.' : 'Incluída. O Regem passa a esperar por ela todo mês.');
      aoGravar();
      aoFechar();
    } catch (e) {
      setErro(`${handleApiError(e, 'Não consegui falar com o Regem.')}${semResposta(e) ? ' Toque de novo: a conta não entra duas vezes.' : ''}`);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialogo
      titulo={conta ? `Mudar: ${[conta.nome, conta.loja].filter(Boolean).join(' · ')}` : 'Incluir conta de todo mês'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!!falta || enviando} onClick={() => void salvar()}>
            {enviando ? 'Um instante…' : conta ? 'Salvar' : 'Incluir'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {!conta && (
          <div className="space-y-1">
            <Label htmlFor="mes-nome">Que conta é</Label>
            <Input id="mes-nome" value={f.nome} maxLength={60} autoComplete="off" placeholder="Ex.: aluguel, seguro, sistema da maquininha" onChange={(e) => mudar({ nome: e.target.value })} data-foco-inicial />
          </div>
        )}
        {!conta && lojas.length > 1 && (
          <div className="space-y-1">
            <Label htmlFor="mes-loja">Loja</Label>
            <Select id="mes-loja" value={f.lojaId} onChange={(e) => mudar({ lojaId: e.target.value })}>
              <option value="">Escolha</option>
              {lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="mes-dia">Costuma chegar até o dia</Label>
          <Select id="mes-dia" value={f.dia} onChange={(e) => mudar({ dia: e.target.value })} aria-describedby="mes-dia-dica">
            <option value="">Ainda não sei</option>
            {DIAS.map((d) => (
              <option key={d} value={d}>
                Dia {d}
              </option>
            ))}
          </Select>
          <p id="mes-dia-dica" className={`break-words text-xs ${texto2}`}>
            {f.dia ? 'O Regem pergunta por ela 3 dias depois deste dia, se ela não chegar.' : 'O Regem aprende o dia com as contas que chegarem.'}
          </p>
        </div>
        <Marca id="mes-corta" marcada={f.corta} aoMudar={(corta) => mudar({ corta })}>
          Sem pagar, ela corta a loja
          <span className={`block text-xs font-normal ${texto2}`}>Como a luz, a água, o gás e a internet. Vem antes das outras em &quot;O que paga primeiro&quot;.</span>
        </Marca>
        {erro && <Erro>{erro}</Erro>}
      </div>
    </Dialogo>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import {
  corpoDoLancar,
  depoisDeLancar,
  dicaDoVencimento,
  faltaParaLancar,
  JA_EXISTE,
  LANCAR_EM_BRANCO,
  limparLinha,
  problemaDaLinha,
  RECORRENCIAS,
  type FormularioDeLancar,
  type ModoDeLancar,
  type Nomeado,
} from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { ImageUpload } from '@/components/ui/image-upload';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { BOTAO_DO_PE } from './pecas';
import { BlocoDoPin, usePin } from './pin';

// ENVIAR BOLETO e LANÇAR À MÃO (protótipo `mockups/regem-contas-a-pagar.html`): a mesma gaveta, com o PIN de aprovação. No boleto, os
// números vêm primeiro e são obrigatórios — é por eles que o Regem confere quem recebe. A conta que não confere entra SEGURADA, e a
// gaveta dela abre em seguida. Lançar não paga nada.

const DICA = 'text-xs break-words';

export function GavetaDeLancar({
  modo,
  inicial,
  categorias,
  lojas,
  aoFechar,
  aoLancar,
  aoAbrir,
}: {
  modo: ModoDeLancar;
  /** "Enviar a conta" de uma conta de todo mês que não chegou já vem com o nome, a categoria e a loja. */
  inicial?: Partial<FormularioDeLancar>;
  categorias: readonly Nomeado[];
  lojas: readonly Nomeado[];
  aoFechar: () => void;
  aoLancar: () => void;
  /** Abre a gaveta da conta: a que ficou segurada, ou a que já existia. */
  aoAbrir: (id: string) => void;
}) {
  const p = usePin(apiContas.pin);
  const [f, setF] = useState<FormularioDeLancar>(() => ({ ...LANCAR_EM_BRANCO, ...inicial, lojaId: lojas.length > 1 ? (inicial?.lojaId ?? '') : '' }));
  const [fornecedores, setFornecedores] = useState<Nomeado[] | null>(null);
  const [semFornecedores, setSemFornecedores] = useState(false);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  // Uma por gaveta aberta: mandar de novo depois de a resposta se perder não lança duas vezes (V149).
  const chave = useRef(uuid()).current;
  const mudar = (campos: Partial<FormularioDeLancar>) => setF((a) => ({ ...a, ...campos }));

  useEffect(() => {
    let vale = true;
    api
      .fornecedores()
      .then((l: unknown) => vale && setFornecedores((Array.isArray(l) ? l : []).map((x: { id: string; nome: string }) => ({ id: x.id, nome: x.nome }))))
      .catch(() => vale && setSemFornecedores(true));
    return () => {
      vale = false;
    };
  }, []);

  const pedeLoja = lojas.length > 1;
  const falta = faltaParaLancar(f, modo, pedeLoja);
  const linhaRuim = problemaDaLinha(f.linha);
  const pronto = !falta && p.completo && !p.travado;
  const boleto = modo === 'boleto';

  const enviar = async () => {
    if (!pronto || enviando) return;
    setEnviando(true);
    setErro('');
    p.setAviso('');
    try {
      const s = await apiContas.lancarAMao(corpoDoLancar(f, chave, p.pin));
      const d = depoisDeLancar(s);
      if (d.tom === 'ok') toast.success(d.texto);
      else toast.info(d.texto, 9000);
      aoLancar();
      aoFechar();
      if (d.tom !== 'ok') aoAbrir(s.id);
    } catch (e) {
      if (p.tratarErro(e)) return;
      const code = e instanceof ApiError ? e.code : undefined;
      const outra = e instanceof ApiError ? (e.details as { id?: unknown } | undefined)?.id : undefined;
      if (code && JA_EXISTE.has(code) && typeof outra === 'string') {
        toast.info(handleApiError(e, 'Esta conta já está nas contas a pagar.'), 9000);
        aoLancar();
        aoFechar();
        aoAbrir(outra);
        return;
      }
      const semResposta = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      setErro(
        `${handleApiError(e, 'Não consegui falar com o Regem.')}${semResposta ? ' Digite o PIN e toque de novo: se a conta já entrou, ela não entra duas vezes.' : ''}`,
      );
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

  const osNumeros = (
    <div className="space-y-1">
      <Label htmlFor="conta-linha">{boleto ? 'Os números do boleto ou da conta' : 'Os números do boleto, se houver'}</Label>
      <Input
        id="conta-linha"
        inputMode="numeric"
        autoComplete="off"
        value={f.linha}
        onChange={(e) => mudar({ linha: limparLinha(e.target.value) })}
        aria-describedby="conta-linha-dica"
        aria-invalid={!!linhaRuim && f.linha.length > 20}
        className="font-mono"
        data-foco-inicial={boleto ? true : undefined}
      />
      <p id="conta-linha-dica" className={`${DICA} ${linhaRuim ? 'font-semibold' : texto2}`}>
        {linhaRuim ?? 'Copie do aplicativo do banco ou digite como está no papel. É por eles que o Regem confere quem recebe.'}
      </p>
    </div>
  );

  return (
    <Gaveta
      titulo={boleto ? 'Enviar boleto' : 'Lançar à mão'}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Cancelar
          </Button>
          {p.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || enviando} onClick={() => void enviar()}>
              {enviando ? 'Um instante…' : 'Lançar com o PIN'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          {boleto
            ? 'O Regem confere quem recebe antes de lançar. Se não conferir, a conta fica segurada, e nada entra nas contas. Lançar não paga: quem paga é você, no aplicativo do banco.'
            : 'Lançar não paga: quem paga é você, no aplicativo do banco.'}
          {lojas.length === 1 && ` Loja: ${lojas[0].nome}.`}
        </p>
        {boleto && osNumeros}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="conta-descricao">O que é a conta</Label>
            <Input id="conta-descricao" value={f.descricao} maxLength={200} autoComplete="off" placeholder={boleto ? 'Ex.: Distribuidora Exemplo, nota 123' : 'Ex.: conserto da coifa'} onChange={(e) => mudar({ descricao: e.target.value })} data-foco-inicial={boleto ? undefined : true} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="conta-fornecedor">Fornecedor do cadastro (opcional)</Label>
            <Select id="conta-fornecedor" value={f.fornecedorId} disabled={!fornecedores} onChange={(e) => mudar({ fornecedorId: e.target.value })} aria-describedby={semFornecedores ? 'conta-fornecedor-dica' : undefined}>
              <option value="">{fornecedores ? 'Nenhum' : semFornecedores ? 'Não consegui ler' : 'Carregando…'}</option>
              {fornecedores?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nome}
                </option>
              ))}
            </Select>
            {semFornecedores && (
              <p id="conta-fornecedor-dica" className={DICA}>
                Não consegui ler os fornecedores agora. Dá para lançar sem escolher.
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="conta-categoria">Categoria</Label>
            <Select id="conta-categoria" value={f.categoria} onChange={(e) => mudar({ categoria: e.target.value })}>
              <option value="">Escolha</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="conta-valor">Valor</Label>
            <InputMoeda id="conta-valor" value={f.valor} onChange={(v) => mudar({ valor: v })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="conta-vencimento">Vencimento</Label>
            <Input id="conta-vencimento" type="date" value={f.vencimento} onChange={(e) => mudar({ vencimento: e.target.value })} aria-describedby="conta-vencimento-dica" />
            <p id="conta-vencimento-dica" className={`${DICA} ${texto2}`}>
              {dicaDoVencimento(f)}
            </p>
          </div>
          {pedeLoja && (
            <div className="space-y-1">
              <Label htmlFor="conta-loja">Loja</Label>
              <Select id="conta-loja" value={f.lojaId} onChange={(e) => mudar({ lojaId: e.target.value })}>
                <option value="">Escolha</option>
                {lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {!boleto && (
            <div className="space-y-1">
              <Label htmlFor="conta-repete">Repete</Label>
              <Select id="conta-repete" value={f.recorrencia} onChange={(e) => mudar({ recorrencia: e.target.value })}>
                {RECORRENCIAS.map((r) => (
                  <option key={r.v} value={r.v}>
                    {r.rotulo}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
        {!boleto && osNumeros}
        <div className="space-y-1">
          <Label htmlFor="conta-foto">A foto do papel (opcional)</Label>
          <ImageUpload id="conta-foto" value={f.foto} onChange={(foto) => mudar({ foto })} alt="A foto do papel" maxDim={2200} />
        </div>
        <BlocoDoPin p={p} id="conta-pin" oQue="Lançar" aoConfirmar={() => void enviar()} />
        {falta && (p.pin.length > 0 || f.descricao || f.linha) && !linhaRuim && (
          <p className={`${DICA} ${texto2}`} role="status">
            {falta}
          </p>
        )}
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {erro}
          </p>
        )}
      </div>
    </Gaveta>
  );
}

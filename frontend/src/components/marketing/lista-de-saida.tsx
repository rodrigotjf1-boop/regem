'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { juntarPaginas, paginaDaResposta, type PaginaDaLista } from '@/components/marketing/campanha-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */
// A LISTA DE QUEM PEDIU PARA SAIR DAS CAMPANHAS (Delivery › Marketing › Campanhas) — só leitura (cresce sozinha com o "SAIR").
// Auditoria de Promoções R1b (06/12/2026):
//  • PROMO-R1-56: em PÁGINAS, com o total REAL contado no servidor (antes parava em 500 e mostrava 500 como o total), busca por
//    parte do nome do cliente ou do número e "Carregar mais";
//  • PROMO-R1-40: carregando e erro próprios — a falha não vira "Ninguém saiu das campanhas ainda": diz que não leu, com "Tentar
//    de novo", e a última lista boa fica na tela.

const PAGINA = 20;
/** O teto da busca (o mesmo do servidor, `BUSCA_MAX_DA_SAIDA`). */
const BUSCA_MAX = 60;

type Estado = { pagina: (PaginaDaLista<any> & { busca: string }) | null; estado: 'carregando' | 'ok' | 'erro'; motivo: string };

const motivoDe = (e: unknown) => (e instanceof Error && e.message ? e.message : 'sem resposta do servidor');

const comoSaiu = (motivo: unknown) =>
  motivo === 'palavra_chave'
    ? 'saiu por "SAIR"'
    : motivo === 'link'
      ? 'saiu por link'
      : motivo === 'cardapio_perfil'
        ? 'desligou no Perfil do cardápio'
        : motivo === 'cardapio_checkout'
          ? 'desmarcou no pedido do cardápio'
          : 'manual';

export function ListaDeSaida() {
  const [digitado, setDigitado] = useState('');
  const [busca, setBusca] = useState('');
  const [lista, setLista] = useState<Estado>({ pagina: null, estado: 'carregando', motivo: '' });
  const [mais, setMais] = useState<{ carregando: boolean; erro: string | null }>({ carregando: false, erro: null });
  const geracao = useRef(0); // só a leitura mais nova pinta a tela (V64)

  // A busca vai ao servidor depois de uma pausa na digitação.
  useEffect(() => {
    const t = setTimeout(() => setBusca(digitado.trim().slice(0, BUSCA_MAX)), 350);
    return () => clearTimeout(t);
  }, [digitado]);

  const ler = useCallback(async (b: string) => {
    const minha = ++geracao.current;
    setLista((l) => ({ ...l, estado: 'carregando', motivo: '' }));
    setMais({ carregando: false, erro: null });
    try {
      const p = paginaDaResposta<any>(await api.crmOptoutLista({ busca: b || null, limite: PAGINA }));
      if (minha !== geracao.current) return;
      if (!p) throw new Error('resposta fora do formato esperado');
      setLista({ pagina: { ...p, busca: b }, estado: 'ok', motivo: '' });
    } catch (e) {
      if (minha !== geracao.current) return;
      setLista((l) => ({ pagina: l.pagina && l.pagina.busca === b ? l.pagina : null, estado: 'erro', motivo: motivoDe(e) }));
    }
  }, []);

  useEffect(() => {
    void ler(busca);
  }, [ler, busca]);

  async function carregarMais() {
    const atual = lista.pagina;
    if (!atual?.proxima) return;
    const minha = geracao.current;
    setMais({ carregando: true, erro: null });
    try {
      const p = paginaDaResposta<any>(await api.crmOptoutLista({ busca: atual.busca || null, apos: atual.proxima, limite: PAGINA }));
      if (minha !== geracao.current) return;
      if (!p) throw new Error('resposta fora do formato esperado');
      const chave = (o: any) => String(o.posicao ?? `${o.telefone}|${o.criado_em}`);
      setLista((l) => (l.pagina ? { ...l, pagina: { ...p, busca: l.pagina.busca, itens: juntarPaginas(l.pagina.itens, p.itens, chave) } } : l));
      setMais({ carregando: false, erro: null });
    } catch (e) {
      if (minha !== geracao.current) return;
      setMais({ carregando: false, erro: motivoDe(e) });
    }
  }

  const pagina = lista.pagina && lista.pagina.busca === busca ? lista.pagina : null;
  const itens = pagina?.itens ?? [];
  const naLista = pagina?.naLista ?? (pagina && !pagina.busca ? pagina.total : null);

  return (
    <Card className="space-y-2 p-4" data-lista-de-saida>
      <h2 className="text-sm font-semibold text-foreground">Lista de exclusão (não receber marketing)</h2>
      <p className="text-[13px] text-foreground/70">
        Preenchida <strong>automaticamente</strong> quando o cliente responde <strong>SAIR</strong> numa campanha (ele recebe a
        confirmação de que não receberá mais ofertas). É só para <strong>controle</strong> — as campanhas nunca disparam para
        estes números.
      </p>
      <div className="max-w-sm space-y-1">
        <Label htmlFor="busca-lista-de-saida" className="text-xs">Buscar na lista</Label>
        <Input
          id="busca-lista-de-saida"
          type="search"
          value={digitado}
          maxLength={BUSCA_MAX}
          onChange={(e) => setDigitado(e.target.value)}
          placeholder="Parte do nome ou do número"
          autoComplete="off"
        />
      </div>
      {pagina && (
        <p className="text-[11px] text-foreground/70" role="status" aria-live="polite">
          {pagina.busca
            ? `${pagina.total} achado(s)${naLista != null ? ` de ${naLista} número(s) na lista` : ''}`
            : `${pagina.total} número(s) na lista`}
          {itens.length < pagina.total ? ` · mostrando ${itens.length}` : ''}
        </p>
      )}

      {lista.estado === 'erro' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-xs">
          <span className="min-w-0 flex-1 basis-48">
            Não consegui ler a lista de exclusão agora ({lista.motivo}).{pagina ? ' A lista abaixo é a última leitura.' : ''}
          </span>
          <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => void ler(busca)}>
            Tentar de novo
          </Button>
        </div>
      )}

      {!pagina ? (
        lista.estado === 'carregando' ? (
          <p className="text-[13px] text-foreground/60" role="status">Carregando a lista…</p>
        ) : null
      ) : itens.length === 0 ? (
        <p className="text-[13px] text-foreground/60">{pagina.busca ? 'Nenhum número da lista com essa busca.' : 'Ninguém saiu das campanhas ainda.'}</p>
      ) : (
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {itens.map((o, i) => (
            <div key={String(o.posicao ?? `${o.telefone}-${i}`)} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-1.5 text-[13px]">
              <span className="min-w-0 break-words font-medium text-foreground">
                {o.nome || 'Cliente'} · <span className="font-mono text-foreground/70">{o.telefone}</span>
              </span>
              <span className="text-[11px] text-foreground/60">
                {comoSaiu(o.motivo)}
                {o.criado_em ? ` · ${new Date(o.criado_em).toLocaleDateString('pt-BR')}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {pagina?.proxima && (
        <div className="flex flex-wrap items-center gap-2">
          {mais.erro && (
            <span role="alert" className="text-xs text-destructive">
              Não consegui ler os próximos ({mais.erro}).
            </span>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void carregarMais()} disabled={mais.carregando}>
            {mais.carregando ? 'Carregando…' : mais.erro ? 'Tentar de novo' : `Carregar mais (mostrando ${itens.length} de ${pagina.total})`}
          </Button>
        </div>
      )}
    </Card>
  );
}

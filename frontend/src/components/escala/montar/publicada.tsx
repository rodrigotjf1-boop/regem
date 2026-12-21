'use client';

import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Faixa, Secao } from '@/components/convocacao/pecas';
import { toast } from '@/lib/toast';
import { periodo } from '@/lib/regras-da-escala';
import { textoDeQuemPrecisaSaber, type Montagem, type Publicacao } from '@/lib/escala-montagem';
import { ListaDeQuemPrecisaSaber } from './quem-precisa-saber';
import { VagasParaOferecer } from './vagas-para-oferecer';

// DEPOIS DE PUBLICAR: o que foi gravado (os números do servidor) e "Quem precisa saber" (EC-9: o Regem não avisa cada pessoa; a
// lista sai pronta para copiar).

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function EscalaPublicada({ m, p, aoMontarOutro }: { m: Montagem; p: Publicacao; aoMontarOutro: () => void }) {
  const quando = m.publicadaEm ? new Date(m.publicadaEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : null;
  const partes = [
    p.novos ? plural(p.novos, 'turno novo', 'turnos novos') : null,
    p.mantidos ? `${plural(p.mantidos, 'turno', 'turnos')} que já ${p.mantidos === 1 ? 'era assim e ficou' : 'eram assim e ficaram'}` : null,
    p.tirados ? `${plural(p.tirados, 'turno de antes saiu', 'turnos de antes saíram')}` : null,
  ].filter(Boolean);
  const copiar = () =>
    navigator.clipboard
      ?.writeText(textoDeQuemPrecisaSaber(p.quemPrecisaSaber, `Escala de ${periodo(p.de, p.ate)} · ${m.loja.nome}`))
      .then(() => toast.success('Lista copiada.'))
      .catch(() => toast.error('Não deu para copiar: selecione a lista e copie.'));
  return (
    <Card className="space-y-5 p-4 sm:p-5">
      <Faixa tom="ok" titulo={`Escala publicada: ${periodo(p.de, p.ate)}.`}>
        {partes.length ? `${partes.join(', ')}. ` : 'Nada mudou: a escala já era esta. '}
        {m.publicadaPorNome || quando ? `Por ${m.publicadaPorNome ?? 'alguém da loja'}${quando ? `, em ${quando}` : ''}.` : ''}
      </Faixa>
      {(p.vagas > 0 || p.vagasSemPosto > 0) && (
        <Faixa tom="aviso" titulo={p.vagas > 0 ? `${plural(p.vagas, 'vaga ficou aberta', 'vagas ficaram abertas')} na Escala.` : 'Os turnos sem gente não viraram vaga.'}>
          {p.vagasSemPosto > 0 && `${plural(p.vagasSemPosto, 'turno não ganhou vaga', 'turnos não ganharam vaga')}: a função não tem outro posto livre naquele dia.`}
        </Faixa>
      )}
      {(p.vagasAbertas ?? []).length > 0 && <VagasParaOferecer vagas={p.vagasAbertas} />}
      <div className="flex flex-wrap gap-2">
        <Link href="/escala" className={buttonVariants({ variant: 'default' })}>
          Ver a Escala
        </Link>
        <Button type="button" variant="outline" onClick={aoMontarOutro}>
          Montar outro período
        </Button>
      </div>
      {p.quemPrecisaSaber.length > 0 && (
        <Secao
          id="quem-precisa-saber"
          titulo="Quem precisa saber"
          extra={
            <Button type="button" size="sm" variant="outline" onClick={() => void copiar()}>
              Copiar a lista
            </Button>
          }
        >
          <p className="max-w-3xl text-sm">O Regem não manda aviso a cada pessoa. Copie a lista e mande do jeito que a loja já usa.</p>
          <ListaDeQuemPrecisaSaber lista={p.quemPrecisaSaber} />
        </Secao>
      )}
    </Card>
  );
}

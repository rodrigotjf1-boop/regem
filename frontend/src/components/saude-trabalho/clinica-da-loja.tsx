'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { telefoneNaTela } from '@/lib/governo';
import { LIMITES, type ClinicaDaLoja } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { GavetaDeEditar } from './gaveta-de-editar';
import { Dica } from './pecas';

// A CLÍNICA DE CADA LOJA (SST-6), nos ajustes do presidente: o nome e por onde a mensagem de "Marcar o exame" vai, o WhatsApp ou o e-mail. É
// para lá que vão os nomes da equipe, e por isso só o presidente muda.

interface Campos { nome: string; por: 'whatsapp' | 'email'; telefone: string; email: string }
const naTela = ({ clinica: c }: ClinicaDaLoja): Campos => ({ nome: c?.nome ?? '', por: c?.email && !c.telefone ? 'email' : 'whatsapp', telefone: telefoneNaTela(c?.telefone ?? null), email: c?.email ?? '' });
const contatoDe = (c: ClinicaDaLoja): string => (c.clinica?.telefone ? `pelo WhatsApp ${telefoneNaTela(c.clinica.telefone)}` : `pelo e-mail ${c.clinica?.email ?? ''}`);

function EditarClinica({ c, voltarPara, aoFechar, aoMudar }: { c: ClinicaDaLoja; voltarPara: string; aoFechar: () => void; aoMudar: (c: ClinicaDaLoja) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [campos, setCampos] = useState<Campos>(() => naTela(c));
  const mudar = (novos: Partial<Campos>) => setCampos((a) => ({ ...a, ...novos }));
  const nome = campos.nome.trim();
  const contato = (campos.por === 'whatsapp' ? campos.telefone : campos.email).trim();
  const nomeRuim = nome !== '' && (nome.length < 2 || /[<>]/.test(nome));
  const antes = naTela(c);
  const mudou = nome !== antes.nome || campos.por !== antes.por || contato !== (campos.por === 'whatsapp' ? antes.telefone : antes.email);

  const salvar = () => {
    if (!mudou || !nome || nomeRuim || !contato) return;
    const corpo = { nome, telefone: campos.por === 'whatsapp' ? contato : null, email: campos.por === 'email' ? contato : null, versao: c.versao };
    void envio.mandar(
      corpo,
      () => apiSaude.guardarClinica(c.loja, corpo),
      (r) => {
        aoMudar(r.clinica);
        toast.success('Clínica salva. Marcar o exame já escreve para ela.');
        aoFechar();
      },
      (e) => {
        const { clinica: agora } = doErro<{ clinica: ClinicaDaLoja }>(e);
        // Outra pessoa mudou a clínica: os campos mostram a de agora, e nada foi gravado.
        if (e.code === 'CLINICA_MUDOU' && agora) {
          aoMudar(agora);
          setCampos(naTela(agora));
        }
        return false;
      },
    );
  };

  return (
    <GavetaDeEditar
      titulo="A clínica dos exames"
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={mudou ? `a clínica de ${c.nomeDaLoja}` : ''}
      pronto={mudou && nome !== '' && !nomeRuim && contato !== ''}
      aoFechar={aoFechar}
      aoSalvar={salvar}
    >
      <p className="break-words">
        <b>{c.nomeDaLoja}</b>
      </p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-nome`}>Nome da clínica</Label>
        <Input
          id={`${id}-nome`}
          value={campos.nome}
          maxLength={LIMITES.nomeDaClinica}
          autoComplete="off"
          onChange={(e) => mudar({ nome: e.target.value })}
          aria-invalid={nomeRuim || undefined}
          aria-describedby={nomeRuim ? `${id}-nome-erro` : undefined}
        />
        {nomeRuim && (
          <p id={`${id}-nome-erro`} role="alert" className="break-words text-xs font-semibold text-destructive">
            O nome da clínica, com ao menos 2 letras.
          </p>
        )}
      </div>
      <Escolhas
        legenda="Por onde a mensagem vai"
        opcoes={[
          { v: 'whatsapp', rotulo: 'WhatsApp' },
          { v: 'email', rotulo: 'E-mail' },
        ]}
        valor={campos.por}
        aoMudar={(por) => mudar({ por })}
      />
      {campos.por === 'whatsapp' ? (
        <div className="space-y-1">
          <Label htmlFor={`${id}-telefone`}>WhatsApp da clínica, com o DDD</Label>
          <Input id={`${id}-telefone`} type="tel" inputMode="tel" autoComplete="off" value={campos.telefone} maxLength={LIMITES.telefoneDaClinica} className="max-w-56" onChange={(e) => mudar({ telefone: e.target.value })} />
        </div>
      ) : (
        <div className="space-y-1">
          <Label htmlFor={`${id}-email`}>E-mail da clínica</Label>
          <Input id={`${id}-email`} type="email" inputMode="email" autoComplete="off" value={campos.email} maxLength={LIMITES.emailDaClinica} onChange={(e) => mudar({ email: e.target.value })} />
        </div>
      )}
      <Dica>A mensagem leva só o nome e a função de cada pessoa. O CPF a pessoa leva.</Dica>
    </GavetaDeEditar>
  );
}

/** A lista das lojas, dentro dos ajustes: qual é a clínica de cada uma, e o botão que muda. Grava sozinha, fora da barra de salvar. */
export function ClinicasDasLojas({ clinicas, voltarPara, aoMudar }: { clinicas: readonly ClinicaDaLoja[]; voltarPara: string; aoMudar: (c: ClinicaDaLoja) => void }) {
  const [aberta, setAberta] = useState<string | null>(null);
  const c = clinicas.find((x) => x.loja === aberta);
  if (!clinicas.length) return <Dica>Nenhuma loja aberta no cadastro.</Dica>;
  return (
    <>
      <ul className="divide-y divide-border text-sm">
        {clinicas.map((x) => (
          <li key={x.loja} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 first:pt-0 last:pb-0" data-clinica={x.loja}>
            <span className="min-w-0 flex-1 basis-52">
              <b className="block break-words">{x.nomeDaLoja}</b>
              <span className={`block break-words ${texto2}`}>{x.clinica ? `${x.clinica.nome}, ${contatoDe(x)}` : 'Falta dizer qual é a clínica.'}</span>
            </span>
            <Button type="button" size="sm" variant="outline" aria-label={`${x.clinica ? 'Mudar a clínica' : 'Dizer qual é a clínica'}: ${x.nomeDaLoja}`} onClick={() => setAberta(x.loja)}>
              {x.clinica ? 'Mudar' : 'Dizer qual é'}
            </Button>
          </li>
        ))}
      </ul>
      {c && <EditarClinica key={c.loja} c={c} voltarPara={voltarPara} aoFechar={() => setAberta(null)} aoMudar={aoMudar} />}
    </>
  );
}

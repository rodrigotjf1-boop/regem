'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { diaBr } from '@/lib/prazos-pessoas';
import { LIMITES, type MotivoDaTroca, type PecaParaEntregar } from '@/lib/saude-trabalho';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { CampoDaFoto, comAFoto, DeQuem, Dica, type PropsDoDialogo } from './pecas';

// ENTREGAR EQUIPAMENTO: a peça da lista (ninguém digita um nome), o dia, o CA da etiqueta quando é proteção, quantas e por que trocou. Quem
// diz que recebeu é a pessoa, no celular dela; no ajuste "assina no papel", é a foto do recibo.

export function DialogoDaEntrega({ g, d, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const { de, ate, pecas, motivos } = d.entrega;
  const primeira = pecas.find((p) => p.nome === alvo) ?? pecas[0];
  const [peca, setPeca] = useState<PecaParaEntregar>(primeira);
  const [dia, setDia] = useState(ate);
  const [ca, setCa] = useState('');
  const [quantas, setQuantas] = useState('1');
  const [motivo, setMotivo] = useState<MotivoDaTroca | ''>(primeira.trocar ?? '');
  const [foto, setFoto] = useState<File | null>(null);
  // A nova é do dia da última em diante: antes disso, a pessoa ainda não tinha a que saiu.
  const campo = { rotulo: 'Quando', min: peca.ultima && peca.ultima > de ? peca.ultima : de, max: ate };
  const quantidade = /^\d{1,2}$/.test(quantas) ? Number(quantas) : 0;
  const quantidadeRuim = quantidade < 1 || quantidade > LIMITES.unidades;
  const pronto = diaCabe(campo, dia) && !quantidadeRuim;

  const escolher = (nome: string) => {
    const nova = pecas.find((p) => p.nome === nome) ?? primeira;
    setPeca(nova);
    setMotivo(nova.trocar ?? '');
    if (!nova.protecao) setCa('');
  };
  const enviar = () => {
    if (!pronto) return;
    const oQue = { peca: peca.nome, dia, quantidade, versao: g.versao, ...(peca.protecao && ca ? { ca } : {}), ...(peca.ultima && motivo ? { trocaMotivo: motivo } : {}) };
    void envio.mandar(oQue, (pedido) => apiSaude.entrega(g.id, { ...oQue, pedido }).then((r) => comAFoto(g.id, d.confirma, r, foto)), ({ r, aviso }) => aoGravar(r, aviso), aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Entregar equipamento" confirmar="Entregar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-peca`}>O que</Label>
        <Select id={`${id}-peca`} value={peca.nome} onChange={(e) => escolher(e.target.value)} data-foco-inicial aria-describedby={peca.ultima ? `${id}-ultima` : undefined}>
          {pecas.map((p) => (
            <option key={p.nome} value={p.nome}>
              {p.nome}
            </option>
          ))}
        </Select>
        {peca.ultima && (
          <p id={`${id}-ultima`} className="break-words text-xs">
            A última foi em {diaBr(peca.ultima)}.
          </p>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} />
        <div className="space-y-1">
          <Label htmlFor={`${id}-quantas`}>Quantas</Label>
          <Input
            id={`${id}-quantas`}
            inputMode="numeric"
            maxLength={2}
            value={quantas}
            onChange={(e) => setQuantas(e.target.value.replace(/\D/g, ''))}
            autoComplete="off"
            className="max-w-24"
            aria-invalid={quantidadeRuim || undefined}
            aria-describedby={`${id}-quantas-dica`}
          />
          <p id={`${id}-quantas-dica`} className={quantidadeRuim ? 'text-xs font-semibold text-destructive' : 'text-xs'}>
            De 1 a {LIMITES.unidades}.
          </p>
        </div>
      </div>
      {peca.ultima && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-motivo`}>Por que trocou</Label>
          <Select id={`${id}-motivo`} value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoDaTroca | '')}>
            {/* Marcada para trocar, a entrega já sabe por quê: a pessoa só muda o motivo. */}
            {!peca.trocar && <option value="">Não foi troca</option>}
            {motivos.map((m) => (
              <option key={m.motivo} value={m.motivo}>
                {m.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      {peca.protecao && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-ca`}>CA, o número da etiqueta</Label>
          <Input id={`${id}-ca`} inputMode="numeric" maxLength={6} value={ca} onChange={(e) => setCa(e.target.value.replace(/\D/g, ''))} autoComplete="off" className="max-w-40" aria-describedby={`${id}-ca-dica`} />
          <p id={`${id}-ca-dica`} className="break-words text-xs">
            Sem o CA, o equipamento não vale como proteção.
          </p>
        </div>
      )}
      {d.confirma === 'papel' && <CampoDaFoto id={`${id}-foto`} rotulo="Foto do recibo assinado" foto={foto} aoEscolher={setFoto} desligado={envio.enviando} />}
      <Dica>
        {d.confirma === 'papel'
          ? `É a foto do recibo assinado que confirma. Sem ela agora, a entrega fica esperando a foto.`
          : `Quem confirma que recebeu é ${g.nome}, no celular. Eu não assino por ninguém.`}
      </Dica>
    </QuadroDoEnvio>
  );
}

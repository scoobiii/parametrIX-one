# GT-IND-1-10MW — referência aberta de turbina a gás industrial

**Escopo:** turbina industrial estacionária, ciclo Brayton aberto, gás natural, classe de potência nominal de 1 a 10 MW.  
**Estado inicial:** `REFERENCE_ARCHITECTURE` / `UNVERIFIED`.  
**Uso:** pesquisa, engenharia de sistemas, treinamento, integração CAD/CAE/CAM e preparação de campanhas de validação.

> Este repositório não contém um projeto liberado para fabricação. Não especifica dimensões finais, materiais qualificados, limites de rotação/temperatura, vida, tolerâncias de rotor, mapa de compressor, projeto de combustor ou setpoints de proteção. Esses dados exigem requisitos aprovados, projeto detalhado, revisão independente e validação física.

## Objetivo e fronteiras

O projeto oferece uma arquitetura aberta rastreável para uma turbina industrial completa: admissão, compressor, combustor, turbina, eixo/caixa de redução quando aplicável, mancais, lubrificação, partida, combustível, controle/proteção, exaustão, gerador/acoplamento, auxiliares, enclosure, fundação e integração de planta.

A faixa 1–10 MW é uma **classe de referência**, não uma garantia de potência líquida. A especificação de cada variante deve declarar separadamente:
- potência elétrica bruta e líquida, ou potência mecânica no eixo;
- condições de referência e condições do local;
- combustível e composição/PCI/Wobbe;
- ciclo simples, recuperado ou cogeração;
- perdas de admissão/exaustão, auxiliares e degradação;
- envelope operacional, emissões, disponibilidade e vida.

Não misturar MW térmicos de entrada, MW mecânicos no eixo e MW elétricos líquidos.

**Separação de projetos:** este é o caso de referência industrial a **gás natural**. Não substitui nem herda a maturidade do UGEE1000BR, que é um protótipo preliminar separado de rotor a etanol. Resultados CAD/CAE desse outro caso não são evidência para esta turbina.

## Estrutura

| Diretório | Conteúdo |
|---|---|
| `spec/` | envelope, requisitos e interfaces versionados |
| `architecture/` | decomposição funcional, interfaces e modos de falha |
| `cad/` | modelos paramétricos, assemblies, desenhos e exportações STEP |
| `cae/` | ciclo termodinâmico, CFD, FEA, térmico, rotor-dinâmica e acústica |
| `cam/` | processos, setups, ferramentas, pós-processadores e simulação |
| `materials/` | materiais, tratamentos, certificados e rastreabilidade |
| `norms/` | registro de normas, aplicabilidade e revisão |
| `verification/` | matriz V&V, planos de ensaio, critérios e incerteza |
| `evidence/` | manifestos e evidências VUC assinadas |
| `tools/gt_reference/` | contrato fail-closed de evidência |
| `tests/` | testes unitários e de contrato |

## Fluxo CAD / CAE / CAM

1. **Requisitos:** congelar potência/saída, condições ISO, combustível, duty cycle, vida, ambiente, ruído, emissões, interfaces e legislação do local.
2. **Ciclo:** OpenMDAO + pyCycle para balanço Brayton, mapas, perdas, bleed/cooling, matching e análise paramétrica. Nenhum mapa genérico substitui mapa medido do componente.
3. **CAD:** FreeCAD/OpenCASCADE e CadQuery para envelopes, interfaces, carcaças, dutos, suportes, instrumentação e assemblies. Rotor/pás e combustor permanecem `UNVERIFIED` até revisão especializada.
4. **CAE:** Gmsh para malha; solver CFD (SU2/OpenFOAM) para aerotermodinâmica; FEA estrutural/térmica/fadiga/fluência; rotor-dinâmica, modal, vibração, vida e análise de falhas. Cada solver deve registrar versão, modelo, malha, convergência e incerteza.
5. **CAM:** estratégia de usinagem, fixtures, ferramentas, tolerâncias, pós-processador e simulação de remoção/colisão. G-code é `UNVERIFIED` até validação no controlador e máquina identificados.
6. **Metrologia e montagem:** rastreabilidade de matéria-prima, tratamento térmico/revestimento, inspeção dimensional, END, balanceamento e registros de montagem.
7. **V&V física:** bancada de componente, combustor, rotor, conjunto e aceitação de desempenho; resultados medidos são separados de simulações e dados sintéticos.

## Gates obrigatórios

- **G0 — Requisitos:** nenhum campo crítico indefinido; unidades e bases de potência explícitas.
- **G1 — Arquitetura:** interfaces, FMEA/HAZID, limites e modos seguros revisados.
- **G2 — Ciclo:** balanço de massa/energia fechado; mapas e condições de contorno rastreados.
- **G3 — CAD:** geometria válida, unidades, tolerâncias, PMI e revisão independente.
- **G4 — CAE:** verificação de malha, convergência, sensibilidade, correlação e limites de uso.
- **G5 — CAM:** pós-processador identificado, simulação de máquina, colisão zero no envelope validado e aprovação de processo.
- **G6 — Materiais/processos:** certificados, lote, tratamento e END rastreáveis.
- **G7 — Segurança:** análise de risco, proteção contra overspeed, chama, gás, incêndio, vibração, temperatura e perda de lubrificação.
- **G8 — Ensaios:** instrumentação calibrada, procedimento aprovado, incerteza, dados brutos e testemunho quando requerido.
- **G9 — Aceitação:** relatório de desempenho, emissões, ruído, vibração, confiabilidade e desvios contratuais.
- **G10 — VUC:** hashes, proveniência, versão de ferramentas, resultado, limitações e revisão independente. Evidência ausente = `UNVERIFIED`; falha = `FAIL`.

## Ensaios mínimos planejados

- caracterização de combustível e sistema de gás;
- estanqueidade/purga e sequência de partida/parada;
- combustor: ignição, estabilidade, blowout, dinâmica de pressão e emissões;
- compressor: mapa, surge/choke e margem de estabilidade;
- turbina/rotor: overspeed em instalação de ensaio qualificada, strain/temperatura, rotor-dinâmica e balanceamento;
- conjunto: vibração, alinhamento, mancais, óleo, temperatura, trips e intertravamentos;
- desempenho: potência corrigida, heat rate, vazão/energia/temperatura de exaustão e balanço de incerteza;
- emissões, ruído, vibração e testes de carga/partida/transientes;
- endurance/reliability e inspeção pós-ensaio.

Ensaios de overspeed, combustão e conjunto exigem instalações, análise de risco e procedimentos aprovados. Este repositório não instrui a execução improvisada desses ensaios.

## Ferramentas e binários no CI

O workflow de referência instala e verifica FreeCAD, Gmsh, CalculiX, CadQuery, OpenMDAO, pyCycle e meshio em runner Linux. Solvers pesados/compilados e pós-processadores específicos de máquina ficam em workflows/containers versionados próprios; sua ausência não pode ser mascarada como teste aprovado.

## Normas

Consulte [norms/registry.json](norms/registry.json). O registro é um mapa de aplicabilidade, não cópia de normas protegidas nem declaração de conformidade. A edição vigente deve ser confirmada no contrato e na jurisdição antes do projeto detalhado.

## Licença e contribuição

O repositório pai usa Apache-2.0. Contribuições devem incluir unidades, fonte, versão do solver, caso reproduzível, limitações e testes. Não aceitar parâmetros inventados como dados de fabricante. Não copiar texto integral, tabelas ou figuras de normas pagas.

## Critério de maturidade

O exemplo inicial é apenas um **skeleton de referência**. A maturidade só avança com evidências:
`CONCEPT → REQUIREMENTS_BASELINED → VERIFIED_MODEL → EXPERIMENTALLY_VALIDATED → INDEPENDENTLY_REVIEWED`.
`CERTIFIED` é um estado externo ao CI e requer organismo competente e documentação formal.

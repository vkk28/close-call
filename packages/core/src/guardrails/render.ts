export interface RenderedGuardrailFormats {
  agentsMd: string;
  claudeMd: string;
  coderabbitYaml: string;
  rovodevMd: string;
}

export function renderGuardrailFormats(params: {
  tag: string;
  areaName: string;
  text: string;
  paths: string[];
}): RenderedGuardrailFormats {
  const paths = params.paths.length > 0 ? params.paths : ['**/*'];
  const pathList = paths.join(', ');

  const agentsMd = [
    `## Close Call Review Rule [${params.tag}] (${params.areaName})`,
    `Applies to: ${pathList}`,
    '',
    `- ${params.text}`,
  ].join('\n');

  const claudeMd = [
    `### Review Guardrail [${params.tag}] — ${params.areaName}`,
    `Scope: ${pathList}`,
    params.text,
  ].join('\n');

  const coderabbitEntries = paths
    .map(
      (p) =>
        `    - path: "${p.replace(/"/g, '')}"\n      instructions: "${params.text.replace(/"/g, "'")}"`,
    )
    .join('\n');
  const coderabbitYaml = ['reviews:', '  path_instructions:', coderabbitEntries].join('\n');

  const rovodevMd = [
    `# Close Call Guardrail [${params.tag}]`,
    `Area: ${params.areaName}`,
    `Paths: ${pathList}`,
    '',
    params.text,
  ].join('\n');

  return {
    agentsMd,
    claudeMd,
    coderabbitYaml,
    rovodevMd,
  };
}

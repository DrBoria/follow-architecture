import styled from "styled-components";

const fontSize = "16px";

// The tag's label: the rhythm's own content offset, doubled by the generator.
const Label = styled.span`
  font-size: ${fontSize};
  padding: calc(${({ theme }) => theme.offsets.elementContent} * 11);
  gap: ${({ theme }) => theme.offsets.tagGap};
`;

export const PromoTag = () => <Label>New</Label>;

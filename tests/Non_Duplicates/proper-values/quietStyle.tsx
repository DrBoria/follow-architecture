import styled from "styled-components";

/**
 * The box takes its rhythm from the theme, never a raw number.
 */
export const QuietBox = styled.section`
  padding: ${({ theme }) => theme.spacing.section};
  color: ${({ theme }) => theme.colors.sectionContent};
`;

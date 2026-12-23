package com.cartera.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.cartera.controller.BootstrapController;
import com.cartera.controller.BootstrapController.Bootstrap;
import com.cartera.dto.portfolio.OperationResponse;
import com.cartera.dto.portfolio.PortfolioDtos.CarteraView;
import com.cartera.model.User;
import com.cartera.repository.UserRepository;
import com.cartera.service.market.CompanyLogoService;
import com.cartera.service.market.DemoPayload;
import com.cartera.service.portfolio.PortfolioService;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import tools.jackson.databind.json.JsonMapper;

class WarmUpTest {

    private final UserRepository users = mock(UserRepository.class);
    private final BootstrapController bootstrap = mock(BootstrapController.class);
    private final PortfolioService portfolio = mock(PortfolioService.class);
    private final WarmUp warmUp = new WarmUp(users, bootstrap, mock(JwtUtil.class), JsonMapper.builder().build(),
            mock(DemoPayload.class), mock(CompanyLogoService.class), portfolio,
            mock(com.cartera.service.auth.PasskeyService.class));

    private static OperationResponse op(String date) {
        return new OperationResponse(1L, date, "X", null, 1.0, 1.0, 0, 1, 1, null, null, null, null, null, false, null, null,
                null, null, null, 0, null, null);
    }

    private User account(OperationResponse... operations) {
        User u = mock(User.class);
        UUID id = UUID.randomUUID();
        when(u.getId()).thenReturn(id);
        when(u.getEmail()).thenReturn(id + "@example.com");
        when(bootstrap.get(eq(new CurrentUser(id, id + "@example.com")), any(), any())).thenReturn(new Bootstrap(null, List.of(),
                List.of(), List.of(), null, null, new CarteraView(List.of(), List.of(operations), Map.of(), Map.of(), List.of(), "", null), null));
        return u;
    }

    @Test
    void preparaLaGraficaDeCadaCuentaConOperacionesYUnFalloNoImpideArrancar() {
        User broken = account(op("2020-01-10"));
        User fine = account(op("2020-01-10"));
        User empty = account();
        when(users.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of(broken, fine, empty)));
        UUID brokenId = broken.getId();
        doThrow(new IllegalStateException("fuente caída")).when(portfolio).history(eq(brokenId), any(), any(), isNull());

        warmUp.start();

        assertThat(warmUp.isRunning()).isTrue();
        verify(portfolio).history(eq(fine.getId()), any(), any(), isNull());
        verify(portfolio, org.mockito.Mockito.never()).history(eq(empty.getId()), any(), any(), any());
    }

    @Test
    void pideElMismoAnoQueLaWeb() {
        LocalDate today = LocalDate.of(2026, 12, 23);
        assertThat(WarmUp.historyFrom(List.of(op("2024-05-01"), op("2026-03-01")), today)).isEqualTo("2025-12-23");
        assertThat(WarmUp.historyFrom(List.of(op("2026-05-01"), op("2026-03-01")), today)).isEqualTo("2026-03-01");
    }
}

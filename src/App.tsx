import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BasketProvider } from './context/BasketContext';
import { ConnectSupabaseScreen } from './components/ConnectSupabaseScreen';
import { Layout } from './components/Layout';
import { AuthPage } from './pages/AuthPage';
import { BasketPage } from './pages/BasketPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { FarmerPortalPage } from './pages/FarmerPortalPage';
import { HomePage } from './pages/HomePage';
import { ImpactPage } from './pages/ImpactPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductPage } from './pages/ProductPage';
import { ShopPage } from './pages/ShopPage';
import { SupportDeskPage } from './pages/SupportDeskPage';
import { SupportPage } from './pages/SupportPage';
import { TrustPage } from './pages/TrustPage';

function AppRoutes() {
  const { mode } = useAuth();

  if (mode === 'needs_setup') {
    return <ConnectSupabaseScreen />;
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/shop" element={<ShopPage />} />
        <Route path="/batch/:id" element={<ProductPage />} />
        <Route path="/basket" element={<BasketPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/support" element={<SupportPage />} />
        <Route path="/farm" element={<FarmerPortalPage />} />
        <Route path="/impact" element={<ImpactPage />} />
        <Route path="/trust" element={<TrustPage />} />
        <Route path="/desk" element={<SupportDeskPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <BasketProvider>
          <AppRoutes />
        </BasketProvider>
      </AuthProvider>
    </HashRouter>
  );
}

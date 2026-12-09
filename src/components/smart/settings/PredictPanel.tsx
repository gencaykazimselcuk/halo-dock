import { useI18n } from "../../../i18n";

export default function PredictPanel() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3 p-1">
      <h3 className="m-0 text-[15px] font-semibold">{t("predict.title")}</h3>
      <p className="m-0 text-[12px] lb-muted">{t("settings.smartComingSoon")}</p>
    </div>
  );
}

import { LAB_GUIDE_LINK, LAB_STATIC_NOTICE } from '../../domain/site';
import { useSite } from '../hooks/site';
import styles from './LabStaticNotice.module.css';

/** What `#/lab…` shows on a static site: the Lab needs the API, which is not served there. */
export function LabStaticNotice() {
  const { labGuideUrl } = useSite();
  return (
    <main className={styles.page} lang="en">
      <div className={styles.box}>
        <p className={styles.brand}>SUM · Dynamic pricing</p>
        <h1 className={styles.title}>Lab</h1>
        <p className={styles.text}>{LAB_STATIC_NOTICE}</p>
        <p className={styles.text}>
          <a href={labGuideUrl}>{LAB_GUIDE_LINK}</a>
        </p>
        <p className={styles.links}>
          <a href="#/">← Home</a>
          <a href="#/play">Play →</a>
        </p>
      </div>
    </main>
  );
}
